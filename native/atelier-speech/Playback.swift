// Atelier's voice: PCM chunks streamed from a speech service, or the system voice, played on the shared audio engine's
// player node, and short cues on a second node of the same engine. The engine is the one the microphone uses
// (AudioHost), so voice processing's echo canceller hears what plays.
import AVFoundation
import Foundation

/// What a `playbackLevel` event is made of: the RMS of what the player node outputs, in windows of 1/15 s. Taps run on
/// an audio thread, so it is behind a lock; nothing is sent unless a voice is playing.
final class LevelMeter: @unchecked Sendable {
  private let lock = NSLock()
  private var active = false
  private var sum: Float = 0
  private var count = 0
  private let out: Output
  private static let window = Int(AudioHost.playFormat.sampleRate / 15)

  init(out: Output) {
    self.out = out
  }

  func setActive(_ on: Bool) {
    lock.withLock {
      active = on
      sum = 0
      count = 0
    }
  }

  func push(_ buffer: AVAudioPCMBuffer) {
    lock.lock()
    defer { lock.unlock() }
    guard active, let samples = buffer.floatChannelData?[0] else { return }
    for i in 0..<Int(buffer.frameLength) {
      sum += samples[i] * samples[i]
      count += 1
      if count >= Self.window {
        out.send(.playbackLevel(db: Double(10 * log10(max(sum / Float(count), 1e-16)))))
        sum = 0
        count = 0
      }
    }
  }
}

/// A buffer from another thread, handed to the main actor.
private struct Handoff: @unchecked Sendable {
  let buffer: AVAudioPCMBuffer
}

@MainActor
final class Playback {
  /// One spoken reply (or one cue): the chunks of one `id`, in the order they came.
  private struct Stream {
    let id: String
    var announced = false
    var ended = false
    /// Chunks scheduled and not yet heard.
    var outstanding = 0
  }

  /// A chunk scheduled on a node, kept until it has been heard: an engine rebuilt under it (a mute, a configuration
  /// change) plays it again from its start.
  private struct Chunk {
    let seq: Int
    let id: String
    let buffer: AVAudioPCMBuffer
  }

  private enum LaneKind: Sendable { case voice, cue }

  /// A player node and what it plays, strictly in order: a stream's chunks go on the node only once every stream before
  /// it has ended (all its chunks are there), so two replies never mix, even when the second one's audio comes first
  /// (two system-voice sentences render at the same time).
  @MainActor
  private final class Lane {
    let kind: LaneKind
    let node: AVAudioPlayerNode
    var streams: [Stream] = []
    var pending: [Chunk] = []
    /// Chunks that came for a stream still waiting for the ones before it, at their own format (converted when they go
    /// on the node, so a converter's filter runs through the audio in the order it plays).
    var held: [String: [AVAudioPCMBuffer]] = [:]
    /// Counts silencings and engine restarts: completions of chunks scheduled before are ignored.
    var epoch = 0
    /// A converter per source format, kept so its filter carries from chunk to chunk.
    var converters: [String: AVAudioConverter] = [:]

    init(_ kind: LaneKind, node: AVAudioPlayerNode) {
      self.kind = kind
      self.node = node
    }
  }

  private let host: AudioHost
  private let out: Output
  private let meter: LevelMeter
  /// Replies, one after the other.
  private let voice: Lane
  /// Cues (a mute, an unmute, the start and the end): heard at once, over a reply that plays.
  private let cues: Lane
  /// Counts silencings of the voice only: a speech being rendered goes on through engine restarts and ends at a
  /// `stopPlayback`.
  private var speechToken = 0
  /// Seconds of audio scheduled so far (self-tests report it).
  private(set) var scheduledSeconds = 0.0
  private var seq = 0
  /// The odd byte a chunk ended on, kept for the next chunk of the same id (a sample is two bytes).
  private var carry: [String: UInt8] = [:]
  private var synths: [String: AVSpeechSynthesizer] = [:]
  private var tapped = false
  private var voiceBusy = false
  /// Voice mode keeps the engine up between replies: the microphone's echo canceller needs it running.
  var keepOutput = false
  /// Told when a reply starts to be played (or waited on) and when none is left: a capture without an echo canceller
  /// stops hearing meanwhile.
  var onVoiceBusy: ((Bool) -> Void)?
  /// Self-tests only: told the id of each chunk as it goes on a node, in that order.
  var onSchedule: ((String) -> Void)?

  init(host: AudioHost, out: Output) {
    self.host = host
    self.out = out
    meter = LevelMeter(out: out)
    voice = Lane(.voice, node: host.player)
    cues = Lane(.cue, node: host.cuePlayer)
    host.outputStarted = { [weak self] in self?.engineStarted() }
  }

  /// Nothing is queued or playing.
  var isIdle: Bool { voice.streams.isEmpty && cues.streams.isEmpty }
  /// A reply is playing (cues aside): what a capture without the echo canceller must not hear.
  var voicePlaying: Bool { !voice.streams.isEmpty }

  func handle(_ command: Command) {
    switch command {
    case let .play(id, pcm, rate, cue): play(cue ? cues : voice, id: id, pcm: pcm, rate: rate)
    case let .playEnd(id): end(id)
    case .stopPlayback: silence(voice)
    case let .say(id, text, voice): say(id: id, text: text, voice: voice)
    case .voices: out.sendVoices(Self.voices())
    default: break
    }
  }

  /// The installed system voices.
  static func voices() -> [VoiceInfo] {
    var seen = Set<String>()
    return AVSpeechSynthesisVoice.speechVoices().compactMap {
      seen.insert($0.identifier).inserted ? VoiceInfo(id: $0.identifier, name: $0.name, lang: $0.language) : nil
    }
  }

  // MARK: Commands

  private func play(_ lane: Lane, id: String, pcm: Data, rate: Int) {
    ensureStream(lane, id)
    var bytes = Data()
    if let odd = carry.removeValue(forKey: id) { bytes.append(odd) }
    bytes.append(pcm)
    if bytes.count % 2 == 1 { carry[id] = bytes.removeLast() }
    let frames = bytes.count / 2
    guard frames > 0, let source = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(rate), channels: 1, interleaved: false),
      let buffer = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: AVAudioFrameCount(frames)),
      let samples = buffer.floatChannelData?[0]
    else { return }
    bytes.withUnsafeBytes { raw in
      for i in 0..<frames {
        let v = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))
        samples[i] = Float(v) / 32768
      }
    }
    buffer.frameLength = AVAudioFrameCount(frames)
    accept(lane, id: id, buffer)
  }

  private func end(_ id: String) {
    for lane in [voice, cues] {
      guard let i = lane.streams.firstIndex(where: { $0.id == id }) else { continue }
      lane.streams[i].ended = true
      release(lane)
      advance(lane)
      return
    }
  }

  /// Silences everything at once, cues included: the audio output is gone.
  func stop() {
    silence(voice)
    silence(cues)
  }

  /// Silences a lane at once: what plays, what is queued, and for the voice the system voice too. Every id that was known
  /// gets its `played` (and a `playing` first, if it never had one), so whoever waits on one is released.
  private func silence(_ lane: Lane) {
    lane.epoch += 1
    if lane.kind == .voice {
      speechToken += 1
      for synth in synths.values { synth.stopSpeaking(at: .immediate) }
      synths.removeAll()
      meter.setActive(false)
    }
    if host.isOutputOpen { lane.node.stop() }
    lane.pending.removeAll()
    lane.held.removeAll()
    let all = lane.streams
    lane.streams.removeAll()
    for s in all {
      carry.removeValue(forKey: s.id)
      if !s.announced { out.send(.playing(id: s.id)) }
      out.send(.played(id: s.id))
    }
    noteVoiceBusy()
    releaseIfIdle()
  }

  /// Speaks `text` with the system voice into the voice's node: AVSpeechSynthesizer renders to buffers instead of the
  /// speakers, and they are played like any chunk.
  private func say(id: String, text: String, voice name: String) {
    ensureStream(voice, id)
    let utterance = AVSpeechUtterance(string: text)
    if !name.isEmpty { utterance.voice = AVSpeechSynthesisVoice(identifier: name) ?? AVSpeechSynthesisVoice(language: name) }
    let synth = AVSpeechSynthesizer()
    synths[id] = synth
    let (buffers, sink) = AsyncStream<Handoff?>.makeStream()
    synth.write(utterance, toBufferCallback: Self.speech(sink))
    let started = speechToken
    Task { @MainActor [weak self] in
      for await item in buffers {
        guard let self, self.speechToken == started else { return }
        if let item { self.accept(self.voice, id: id, item.buffer) } else {
          self.synths.removeValue(forKey: id)
          self.end(id)
        }
      }
    }
  }

  // MARK: Queue

  private func ensureStream(_ lane: Lane, _ id: String) {
    guard !lane.streams.contains(where: { $0.id == id }) else { return }
    lane.streams.append(Stream(id: id))
    noteVoiceBusy()
  }

  /// A chunk of `id` at its own format: on the node now if every stream before it has ended, held until then otherwise.
  private func accept(_ lane: Lane, id: String, _ buffer: AVAudioPCMBuffer) {
    guard buffer.frameLength > 0, lane.streams.contains(where: { $0.id == id }) else { return }
    lane.held[id, default: []].append(buffer)
    release(lane)
  }

  /// Puts on the node the held chunks of every stream whose predecessors have all ended, in stream order.
  private func release(_ lane: Lane) {
    for stream in lane.streams {
      if let chunks = lane.held.removeValue(forKey: stream.id) {
        for buffer in chunks { schedule(lane, id: stream.id, converted(lane, buffer)) }
      }
      if !stream.ended { return }
    }
  }

  private func schedule(_ lane: Lane, id: String, _ buffer: AVAudioPCMBuffer?) {
    guard let buffer, buffer.frameLength > 0, let i = lane.streams.firstIndex(where: { $0.id == id }) else { return }
    do {
      try host.openOutput()
    } catch {
      out.send(.error(.internal, text: "\(error)"))
      return
    }
    lane.streams[i].outstanding += 1
    scheduledSeconds += Double(buffer.frameLength) / buffer.format.sampleRate
    seq += 1
    onSchedule?(id)
    let chunk = Chunk(seq: seq, id: id, buffer: buffer)
    lane.pending.append(chunk)
    enqueue(lane, chunk)
    announceHead(lane)
  }

  private func enqueue(_ lane: Lane, _ chunk: Chunk) {
    lane.node.scheduleBuffer(chunk.buffer, completionCallbackType: host.completionType, completionHandler: Self.completion(self, lane.kind, chunk.seq, lane.epoch))
    if !lane.node.isPlaying { lane.node.play() }
  }

  /// Handlers made outside the main actor: audio threads call them, and a closure written inside an isolated method
  /// would be checked to run on the main actor.
  private nonisolated static func completion(_ playback: Playback, _ kind: LaneKind, _ seq: Int, _ epoch: Int) -> @Sendable (AVAudioPlayerNodeCompletionCallbackType) -> Void {
    { [weak playback] _ in
      Task { @MainActor in playback?.heard(kind, seq, epoch: epoch) }
    }
  }

  private nonisolated static func levelTap(_ meter: LevelMeter) -> AVAudioNodeTapBlock {
    { buffer, _ in meter.push(buffer) }
  }

  private nonisolated static func speech(_ sink: AsyncStream<Handoff?>.Continuation) -> @Sendable (AVAudioBuffer) -> Void {
    { buffer in
      // An empty buffer ends the speech.
      if let pcm = buffer as? AVAudioPCMBuffer, pcm.frameLength > 0 { sink.yield(Handoff(buffer: pcm)) } else { sink.yield(nil); sink.finish() }
    }
  }

  /// A chunk's completion. One that comes while the engine is stopped is no sign the chunk was heard: an engine the system
  /// stops (the device changing rate, a headset switching profile as its microphone opens or closes) hands back every
  /// chunk still scheduled, before it says it stopped. Those stay pending and play again once the engine runs; taken as
  /// heard, they would be skipped, words missing from the middle of a reply. A chunk heard just before such a stop may
  /// play twice.
  private func heard(_ kind: LaneKind, _ seq: Int, epoch: Int) {
    let lane = kind == .voice ? voice : cues
    guard epoch == lane.epoch, host.isOutputRunning, let at = lane.pending.firstIndex(where: { $0.seq == seq }) else { return }
    let chunk = lane.pending.remove(at: at)
    if let i = lane.streams.firstIndex(where: { $0.id == chunk.id }) { lane.streams[i].outstanding -= 1 }
    advance(lane)
  }

  /// The first stream's `playing`, once it has audio queued.
  private func announceHead(_ lane: Lane) {
    guard let head = lane.streams.first, !head.announced, head.outstanding > 0 else { return }
    lane.streams[0].announced = true
    if lane.kind == .voice { meter.setActive(true) }
    out.send(.playing(id: head.id))
  }

  /// Streams that have been heard to the end are done, in order; the next one starts.
  private func advance(_ lane: Lane) {
    while let head = lane.streams.first, head.ended, head.outstanding == 0, lane.held[head.id] == nil {
      lane.streams.removeFirst()
      if !head.announced { out.send(.playing(id: head.id)) }
      out.send(.played(id: head.id))
      carry.removeValue(forKey: head.id)
      announceHead(lane)
    }
    if lane.kind == .voice, lane.streams.isEmpty { meter.setActive(false) }
    noteVoiceBusy()
    releaseIfIdle()
  }

  private func noteVoiceBusy() {
    let busy = !voice.streams.isEmpty
    guard busy != voiceBusy else { return }
    voiceBusy = busy
    onVoiceBusy?(busy)
  }

  private func releaseIfIdle() {
    if isIdle, !keepOutput { host.closeOutput() }
  }

  /// A new engine with the player nodes is running: the level tap goes in, and what had not been heard plays again.
  private func engineStarted() {
    if tapped { voice.node.removeTap(onBus: 0) }
    voice.node.installTap(onBus: 0, bufferSize: 2048, format: nil, block: Self.levelTap(meter))
    tapped = true
    for lane in [voice, cues] {
      lane.epoch += 1
      // Whatever an earlier engine left queued on the node is dropped first, so no chunk plays twice.
      lane.node.stop()
      for chunk in lane.pending { enqueue(lane, chunk) }
    }
  }

  // MARK: Conversion

  /// Self-tests only: `buffer` converted as a reply's chunk would be.
  func convertForTest(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? { converted(voice, buffer) }

  /// `buffer` at the player's format, through the lane's converter for its exact format (rate, channels, sample type,
  /// layout): a converter made for one format can't take another.
  private func converted(_ lane: Lane, _ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    let target = AudioHost.playFormat
    let format = buffer.format
    if format == target { return buffer }
    let key = "\(format.sampleRate)|\(format.channelCount)|\(format.commonFormat.rawValue)|\(format.isInterleaved)"
    if lane.converters[key] == nil { lane.converters[key] = AVAudioConverter(from: format, to: target) }
    guard let converter = lane.converters[key] else { return nil }
    let capacity = AVAudioFrameCount((Double(buffer.frameLength) * target.sampleRate / format.sampleRate).rounded(.up)) + 64
    guard let result = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return nil }
    let given = Given(buffer)
    var error: NSError?
    let status = converter.convert(to: result, error: &error) { _, inputStatus in
      guard let b = given.take() else {
        inputStatus.pointee = .noDataNow
        return nil
      }
      inputStatus.pointee = .haveData
      return b
    }
    return status == .error ? nil : result
  }
}
