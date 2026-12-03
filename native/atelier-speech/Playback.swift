// Atelier's voice: PCM chunks streamed from a speech service, or the system voice, played on the shared audio engine's
// player node. The engine is the one the microphone uses (AudioHost), so voice processing's echo canceller hears what
// plays.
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
  /// One spoken reply: the chunks of one `id`, in the order they came.
  private struct Stream {
    let id: String
    var announced = false
    var ended = false
    /// Chunks scheduled and not yet heard.
    var outstanding = 0
  }

  /// A chunk scheduled on the node, kept until it has been heard: an engine rebuilt under it (a mute, a configuration
  /// change) plays it again from its start.
  private struct Chunk {
    let seq: Int
    let id: String
    let buffer: AVAudioPCMBuffer
  }

  private let host: AudioHost
  private let out: Output
  private let meter: LevelMeter
  private var streams: [Stream] = []
  private var pending: [Chunk] = []
  /// Counts silencings and engine restarts: completions of chunks scheduled before are ignored.
  private var epoch = 0
  /// Counts silencings only: a speech being rendered goes on through engine restarts and ends at a `stopPlayback`.
  private var speechToken = 0
  /// Seconds of audio scheduled so far (self-tests report it).
  private(set) var scheduledSeconds = 0.0
  private var seq = 0
  private var converters: [Double: AVAudioConverter] = [:]
  /// The odd byte a chunk ended on, kept for the next chunk of the same id (a sample is two bytes).
  private var carry: [String: UInt8] = [:]
  private var synths: [String: AVSpeechSynthesizer] = [:]
  private var tapped = false
  /// Voice mode keeps the engine up between replies: the microphone's echo canceller needs it running.
  var keepOutput = false

  init(host: AudioHost, out: Output) {
    self.host = host
    self.out = out
    meter = LevelMeter(out: out)
    host.outputStarted = { [weak self] in self?.engineStarted() }
  }

  /// Nothing is queued or playing.
  var isIdle: Bool { streams.isEmpty }

  func handle(_ command: Command) {
    switch command {
    case let .play(id, pcm, rate): play(id: id, pcm: pcm, rate: rate)
    case let .playEnd(id): end(id)
    case .stopPlayback: stop()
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

  private func play(id: String, pcm: Data, rate: Int) {
    ensureStream(id)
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
    schedule(id: id, converted(buffer))
  }

  private func end(_ id: String) {
    guard let i = streams.firstIndex(where: { $0.id == id }) else { return }
    streams[i].ended = true
    advance()
  }

  /// Silences everything at once: what plays, what is queued, the system voice. Every id that was known gets its
  /// `played` (and a `playing` first, if it never had one), so whoever waits on one is released.
  func stop() {
    epoch += 1
    speechToken += 1
    for synth in synths.values { synth.stopSpeaking(at: .immediate) }
    synths.removeAll()
    if host.isOutputOpen { host.player.stop() }
    pending.removeAll()
    carry.removeAll()
    meter.setActive(false)
    let all = streams
    streams.removeAll()
    for s in all {
      if !s.announced { out.send(.playing(id: s.id)) }
      out.send(.played(id: s.id))
    }
    releaseIfIdle()
  }

  /// Speaks `text` with the system voice into the same node: AVSpeechSynthesizer renders to buffers instead of the
  /// speakers, and they are played like any chunk.
  private func say(id: String, text: String, voice: String) {
    ensureStream(id)
    let utterance = AVSpeechUtterance(string: text)
    if !voice.isEmpty { utterance.voice = AVSpeechSynthesisVoice(identifier: voice) ?? AVSpeechSynthesisVoice(language: voice) }
    let synth = AVSpeechSynthesizer()
    synths[id] = synth
    let (buffers, sink) = AsyncStream<Handoff?>.makeStream()
    synth.write(utterance, toBufferCallback: Self.speech(sink))
    let started = speechToken
    Task { @MainActor [weak self] in
      for await item in buffers {
        guard let self, self.speechToken == started else { return }
        if let item { self.schedule(id: id, self.converted(item.buffer)) } else {
          self.synths.removeValue(forKey: id)
          self.end(id)
        }
      }
    }
  }

  // MARK: Queue

  private func ensureStream(_ id: String) {
    if !streams.contains(where: { $0.id == id }) { streams.append(Stream(id: id)) }
  }

  private func schedule(id: String, _ buffer: AVAudioPCMBuffer?) {
    guard let buffer, buffer.frameLength > 0, let i = streams.firstIndex(where: { $0.id == id }) else { return }
    do {
      try host.openOutput()
    } catch {
      out.send(.error(.internal, text: "\(error)"))
      return
    }
    streams[i].outstanding += 1
    scheduledSeconds += Double(buffer.frameLength) / buffer.format.sampleRate
    seq += 1
    let chunk = Chunk(seq: seq, id: id, buffer: buffer)
    pending.append(chunk)
    enqueue(chunk)
    announceHead()
  }

  private func enqueue(_ chunk: Chunk) {
    let (seq, current) = (chunk.seq, epoch)
    host.player.scheduleBuffer(chunk.buffer, completionCallbackType: host.completionType, completionHandler: Self.completion(self, seq, current))
    if !host.player.isPlaying { host.player.play() }
  }

  /// Handlers made outside the main actor: audio threads call them, and a closure written inside an isolated method
  /// would be checked to run on the main actor.
  private nonisolated static func completion(_ playback: Playback, _ seq: Int, _ epoch: Int) -> @Sendable (AVAudioPlayerNodeCompletionCallbackType) -> Void {
    { [weak playback] _ in
      Task { @MainActor in playback?.heard(seq, epoch: epoch) }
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

  private func heard(_ seq: Int, epoch: Int) {
    guard epoch == self.epoch, let at = pending.firstIndex(where: { $0.seq == seq }) else { return }
    let chunk = pending.remove(at: at)
    if let i = streams.firstIndex(where: { $0.id == chunk.id }) { streams[i].outstanding -= 1 }
    advance()
  }

  /// The first stream's `playing`, once it has audio queued.
  private func announceHead() {
    guard let head = streams.first, !head.announced, head.outstanding > 0 else { return }
    streams[0].announced = true
    meter.setActive(true)
    out.send(.playing(id: head.id))
  }

  /// Streams that have been heard to the end are done, in order; the next one starts.
  private func advance() {
    while let head = streams.first, head.ended, head.outstanding == 0 {
      streams.removeFirst()
      if !head.announced { out.send(.playing(id: head.id)) }
      out.send(.played(id: head.id))
      carry.removeValue(forKey: head.id)
      announceHead()
    }
    if streams.isEmpty { meter.setActive(false) }
    releaseIfIdle()
  }

  private func releaseIfIdle() {
    if streams.isEmpty, !keepOutput { host.closeOutput() }
  }

  /// A new engine with the player node is running: its level tap goes in, and what had not been heard plays again.
  private func engineStarted() {
    if tapped { host.player.removeTap(onBus: 0) }
    host.player.installTap(onBus: 0, bufferSize: 2048, format: nil, block: Self.levelTap(meter))
    tapped = true
    epoch += 1
    // Whatever an earlier engine left queued on the node is dropped first, so no chunk plays twice.
    host.player.stop()
    for chunk in pending { enqueue(chunk) }
  }

  // MARK: Conversion

  /// `buffer` at the player's format. A converter per source rate lives on, so its filter carries from chunk to chunk.
  private func converted(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    let target = AudioHost.playFormat
    let rate = buffer.format.sampleRate
    if buffer.format == target { return buffer }
    let key = rate * 100 + Double(buffer.format.commonFormat.rawValue)
    if converters[key] == nil { converters[key] = AVAudioConverter(from: buffer.format, to: target) }
    guard let converter = converters[key] else { return nil }
    let capacity = AVAudioFrameCount((Double(buffer.frameLength) * target.sampleRate / rate).rounded(.up)) + 64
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
