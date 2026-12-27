// Audio for the recognizer: the way from captured buffers to the analyzer (Feed), and the microphone (MicCapture).
import AVFoundation
import CoreMedia
import Speech

/// Where a dictation's audio comes from: the microphone, or a file played at real-time pace in the self-test.
@MainActor
protocol AudioSource: AnyObject {
  /// Starts sending audio to `feed`; returns the device's name and its sample rate.
  func start(into feed: Feed) throws -> (device: String, rate: Double)
  /// Stops sending audio. Once it returns, nothing more reaches the feed from this source.
  func stop()
  /// Closes the audio for a mute while the capture goes on (the microphone, really).
  func suspend() throws
  /// Reopens it.
  func resume() throws
  /// Whether the audio comes through voice processing's echo canceller, which removes the voice that plays.
  var voiceProcessing: Bool { get }
  /// The device the audio comes from now and its sample rate, which change when another device takes the place of the
  /// one `start` named (plugged in or out mid-capture). Nil when the source can't tell.
  var current: (device: String, rate: Double)? { get }
}

extension AudioSource {
  func suspend() throws {}
  func resume() throws {}
  var voiceProcessing: Bool { false }
  var current: (device: String, rate: Double)? { nil }
}

struct CaptureError: Error, CustomStringConvertible {
  let description: String
}

/// From captured buffers to the analyzer: each buffer is measured (the `level` events), converted to the analyzer's
/// format and yielded to its input. Buffers arrive on audio threads, so everything here is behind a lock; once `close()`
/// returns, no buffer reaches the analyzer until the next `open()`.
///
/// Audio reaches the analyzer from the first buffer, but `level` events wait for `announce`, which sends `mic` and
/// `listening` under the same lock: Atelier always hears that the mic is open before it gets a level.
///
/// The last seconds of audio given are kept, so an analyzer that takes the place of another in the middle of a capture
/// (`retarget`) hears again what came after a given moment: nothing said meanwhile is lost.
final class Feed: @unchecked Sendable {
  private let lock = NSLock()
  let format: AVAudioFormat
  private var input: AsyncStream<AnalyzerInput>.Continuation
  private let out: Output
  private let broken: @Sendable (String) -> Void
  private var isOpen = false
  /// Whether `recent` keeps the audio given: in a voice capture, while it is open.
  private var keeping = false
  /// Half duplex: while a reply plays, the audio goes nowhere (no analyzer, no levels, no energy).
  private var gated = false
  private var levelsOn = false
  /// A voice capture's announcement waiting for the microphone's sound (`ReadyGate`); nil once sent, or when none waits.
  private var pending: (@Sendable () -> Void)?
  /// Whether `pending` still goes out if the feed closes first (an unmute's answer), rather than with it (a start's).
  private var pendingOnClose = false
  private var ready = ReadyGate()
  /// Counts announcements set to wait: a fallback meant for one never sends a later one.
  private var announcements = 0
  private var energy: (@Sendable (Double) -> Void)?
  private var converter: AVAudioConverter?
  private var converterFormat: AVAudioFormat?
  private var frames: AVAudioFramePosition = 0
  /// The audio given lately, each buffer with where it starts on the analyzer's timeline. Kept only while `keeping`, and
  /// let go at `close()`: a dictation's audio is never held, nor a capture's once it ends.
  private var recent: [(at: AVAudioFramePosition, buffer: AVAudioPCMBuffer)] = []
  /// How much audio `recent` keeps, in frames.
  private let keep: AVAudioFramePosition
  private var levelSum: Float = 0
  private var levelCount = 0
  /// Level events per second of audio, whatever size the buffers come in (macOS taps often hand over 100 ms at once).
  private static let levelsPerSecond = 15.0

  /// `keep`: how much of the audio given lately stays for `retarget`. `broken` is called once, from an audio thread, when
  /// a buffer can't be converted: capture is then useless.
  init(format: AVAudioFormat, input: AsyncStream<AnalyzerInput>.Continuation, out: Output, keep: Duration,
       broken: @escaping @Sendable (String) -> Void) {
    self.format = format
    self.input = input
    self.out = out
    let seconds = Double(keep.components.seconds) + Double(keep.components.attoseconds) / 1e18
    self.keep = AVAudioFramePosition((seconds * format.sampleRate).rounded(.up))
    self.broken = broken
  }

  /// `energy` gets the RMS (dB) of each window of 1/15 s, from an audio thread, under the feed's lock: it must be quick
  /// and must not call back into the feed. Voice mode finds the start and the end of speech with it.
  func onEnergy(_ energy: (@Sendable (Double) -> Void)?) {
    lock.withLock { self.energy = energy }
  }

  /// `keeping`: the audio given is kept for `retarget` (a voice capture). The audio starts afresh: the converter lets go
  /// of what it still holds from before the last close (the end of a muted word, of the dictation before).
  func open(keeping: Bool = false) {
    lock.withLock {
      isOpen = true
      self.keeping = keeping
      levelsOn = false
      pending = nil
      levelSum = 0
      levelCount = 0
      converter?.reset()
    }
  }

  /// Runs `send` (the `mic` and `listening` events) with no buffer in between, then lets `level` events through.
  func announce(_ send: () -> Void) {
    lock.withLock {
      send()
      levelsOn = true
    }
  }

  /// Like `announce`, once the microphone gives sound (`ReadyGate`): sent from the audio thread, with the buffer that
  /// makes it ready, before that buffer's level. `orOnClose`: sent when the feed closes first, rather than let go with
  /// it. Returns the announcement's number, for `announceNow`.
  func announceOnSound(orOnClose: Bool = false, _ send: @escaping @Sendable () -> Void) -> Int {
    lock.withLock {
      announcements += 1
      pending = send
      pendingOnClose = orOnClose
      ready = ReadyGate()
      return announcements
    }
  }

  /// Sends announcement `number` now if it still waits: the microphone gave no audio in time.
  func announceNow(_ number: Int) {
    lock.withLock { if number == announcements { release() } }
  }

  /// Under the lock.
  private func release() {
    guard let send = pending else { return }
    pending = nil
    send()
    levelsOn = true
  }

  /// `announcing`: an announcement still waiting for the microphone's sound goes out first, whatever it is (a mute: the
  /// capture goes on, only closed); otherwise only one that must (an unmute's answer), and a start's is let go with it.
  func close(announcing: Bool = false) {
    lock.withLock {
      if announcing || pendingOnClose { release() }
      isOpen = false
      levelsOn = false
      pending = nil
      keeping = false
      recent = []
    }
  }

  /// Stops (or lets through again) the audio while the capture stays open: the microphone hears nothing meanwhile. A
  /// change starts afresh: the level window begun before it and the audio the converter still holds from before it are
  /// let go, so a word the gate cut in two is neither taken for speech nor heard by the analyzer once it reopens.
  func gate(_ on: Bool) {
    lock.withLock {
      guard on != gated else { return }
      gated = on
      levelSum = 0
      levelCount = 0
      converter?.reset()
    }
  }

  /// Self-tests only: the seconds of audio kept for `retarget`.
  var keptSecondsForTest: Double {
    lock.withLock { Double(recent.reduce(0) { $0 + Int($1.buffer.frameLength) }) / format.sampleRate }
  }

  /// Self-tests only: the loudest 16-bit sample of the audio kept for `retarget`, as the analyzer got it.
  var keptPeakForTest: Int {
    lock.withLock {
      recent.reduce(0) { peak, piece in
        guard let data = piece.buffer.int16ChannelData else { return peak }
        return (0..<Int(piece.buffer.frameLength)).reduce(peak) { Swift.max($0, abs(Int(data[0][$1]))) }
      }
    }
  }

  /// The end of all the audio given to the analyzer so far, on its own timeline (results' ranges are on it too).
  var fedTime: CMTime {
    lock.withLock { CMTime(value: CMTimeValue(frames), timescale: CMTimeScale(format.sampleRate)) }
  }

  /// From now on the audio goes to `input`, a new analyzer's, which first gets again the audio given since `from`, a
  /// moment on the old timeline: the end of the audio fed, or the end of the words sent last, which may fall inside a
  /// buffer. Only whole buffers are given again, those that start at or after `from`: the one that holds it is skipped,
  /// so up to one buffer (~100 ms) after `from` goes unheard rather than words already sent being heard twice. The new
  /// timeline starts at the first buffer given again (at the end of the audio fed when there is none). Under the lock,
  /// so no buffer goes to the old analyzer once the new one has its share.
  func retarget(_ input: AsyncStream<AnalyzerInput>.Continuation, from: CMTime) {
    lock.withLock {
      let start = AVAudioFramePosition((from.seconds * format.sampleRate).rounded())
      let again = recent.filter { $0.at >= start }
      let origin = again.first?.at ?? frames
      for piece in again { input.yield(AnalyzerInput(buffer: piece.buffer)) }
      recent = again.map { (at: $0.at - origin, buffer: $0.buffer) }
      frames -= origin
      self.input = input
    }
  }

  func push(_ buffer: AVAudioPCMBuffer) {
    lock.lock()
    defer { lock.unlock() }
    guard isOpen, !gated, buffer.frameLength > 0 else { return }
    if pending != nil, ready.take(peak: Self.peak(buffer), seconds: Double(buffer.frameLength) / buffer.format.sampleRate) { release() }
    measure(buffer)
    if converterFormat != buffer.format {
      converter = AVAudioConverter(from: buffer.format, to: format)
      // The first channel, the one `measure` reads. Voice processing gives the same voice in several channels that say
      // nothing of what they are (7 on a MacBook Air's own microphone, 3 on AirPods): left to choose, the converter
      // takes none of them, and the analyzer hears silence.
      if buffer.format.channelCount > 1 { converter?.channelMap = Array(repeating: 0, count: Int(format.channelCount)) }
      converterFormat = buffer.format
    }
    guard let converter else {
      isOpen = false
      broken("no converter from \(buffer.format) to \(format)")
      return
    }
    let capacity = AVAudioFrameCount((Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate).rounded(.up)) + 32
    guard let converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return }
    let given = Given(buffer)
    var error: NSError?
    let status = converter.convert(to: converted, error: &error) { _, inputStatus in
      guard let b = given.take() else {
        inputStatus.pointee = .noDataNow
        return nil
      }
      inputStatus.pointee = .haveData
      return b
    }
    if status == .error {
      isOpen = false
      broken("conversion failed: \(error.map { "\($0)" } ?? "unknown")")
      return
    }
    guard converted.frameLength > 0 else { return }
    if keeping { recent.append((at: frames, buffer: converted)) }
    frames += AVAudioFramePosition(converted.frameLength)
    let oldest = frames - keep
    recent.removeAll { $0.at + AVAudioFramePosition($0.buffer.frameLength) <= oldest }
    input.yield(AnalyzerInput(buffer: converted))
  }

  /// The loudest sample of `buffer`'s first channel; a format with no float samples counts as sound.
  private static func peak(_ buffer: AVAudioPCMBuffer) -> Float {
    guard let samples = buffer.floatChannelData?[0] else { return 1 }
    var loudest: Float = 0
    for i in 0..<Int(buffer.frameLength) { loudest = max(loudest, abs(samples[i])) }
    return loudest
  }

  /// One `level` event (RMS, in dB) per 1/15 s of audio, once announced: the pill's waveform.
  private func measure(_ buffer: AVAudioPCMBuffer) {
    guard levelsOn, let samples = buffer.floatChannelData?[0] else { return }
    let window = max(1, Int(buffer.format.sampleRate / Self.levelsPerSecond))
    for i in 0..<Int(buffer.frameLength) {
      levelSum += samples[i] * samples[i]
      levelCount += 1
      if levelCount >= window {
        let db = Double(10 * log10(max(levelSum / Float(levelCount), 1e-16)))
        out.send(.level(db: db))
        energy?(db)
        levelSum = 0
        levelCount = 0
      }
    }
  }
}

/// When a voice capture's microphone is announced, from its buffers' loudest samples: with the first buffer that
/// carries sound. A Bluetooth headset switching to its microphone's profile as it opens gives digital silence for a while
/// (AirPods: about 0.4 s), and its speaker loses what plays meanwhile: the start cue, played as the microphone is
/// announced, came out cut. A microphone that starts silent is announced once its sound has run `settle` (the link
/// settling: AirPods put out a burst there that was taken for speech); one that stays silent (muted in hardware) after
/// `cap` of silence anyway.
struct ReadyGate {
  static let settle = 0.5
  static let cap = 2.0
  /// Below this a sample is silence: digital zeros, or dither far under any microphone's noise (-120 dBFS).
  static let floor: Float = 1e-6
  /// The longest the announcement waits on the clock, for a microphone that gives no audio at all.
  static let longest: Duration = .milliseconds(2500)
  private var silent = 0.0
  private var sinceSound: Double?

  /// One buffer, by its loudest sample and its length: whether the microphone is announced with it.
  mutating func take(peak: Float, seconds: Double) -> Bool {
    // Sums of tenths of a second fall a hair short of the round number they make.
    let slack = 1e-9
    if let s = sinceSound {
      sinceSound = s + seconds
      return s + seconds >= Self.settle - slack
    }
    if peak > Self.floor {
      if silent == 0 { return true }
      sinceSound = seconds
      return seconds >= Self.settle - slack
    }
    silent += seconds
    return silent >= Self.cap - slack
  }
}

/// A buffer handed to the converter exactly once: a converter asks for more input until told there is none for now.
final class Given: @unchecked Sendable {
  private var buffer: AVAudioPCMBuffer?
  init(_ buffer: AVAudioPCMBuffer) { self.buffer = buffer }
  func take() -> AVAudioPCMBuffer? {
    defer { buffer = nil }
    return buffer
  }
}

/// The audio engine, one for everything that touches the audio hardware: the microphone's tap and the player nodes that
/// play Atelier's voice and its cues. Voice processing's echo canceller works only when the sound it must remove goes
/// through the same engine as the microphone, so capture and playback share this one.
///
/// What the engine is built from is `wantInput` (the tap), `voiceProcessing` and `wantOutput` (the player nodes);
/// `apply()` builds it when that changed and leaves a running engine alone otherwise. An engine with no input and no
/// output is not kept at all, so dictation (input only) opens exactly what it did before playback existed.
///
/// A mute closes the microphone for real, which an engine that keeps running cannot do: its input stays open for as
/// long as it runs, tap or not, and with voice processing the input and output are one unit. So muting rebuilds the
/// engine without an input, output-only (a short gap in what plays, which playback covers by playing its unfinished
/// buffers again); unmuting rebuilds it with the input.
@MainActor
final class AudioHost {
  /// What the player nodes play and the mixer takes: chunks at any rate are converted to this one.
  nonisolated static let playFormat = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1)!

  let player = AVAudioPlayerNode()
  /// The cues' node, next to the voice's: a cue plays at once over a reply, and the echo canceller hears it too.
  let cuePlayer = AVAudioPlayerNode()
  /// Called after a configuration change was recovered (capture goes on).
  var restarted: (@MainActor () -> Void)?
  /// Called when the engine could not be recovered.
  var lost: (@MainActor (String) -> Void)?
  /// Called each time an engine with the player nodes has started, so playback can resume on it.
  var outputStarted: (@MainActor () -> Void)?
  /// Called after each change of the engine wanted (`voiceProcessingOn` may differ from before: the owner compares).
  var voiceProcessingChanged: (@MainActor () -> Void)?

  private let manual: Bool
  /// Self-tests only: the next builds fail right after the engine is made, before anything is attached.
  var failBuild = false
  /// Self-tests only: a configuration change rebuilds the engine, as it does with voice processing on.
  var rebuildOnChangeForTest = false
  /// Self-tests only: the engine running now, and the count of engines built.
  var engineForTest: AVAudioEngine? { engine }
  var buildForTest: Int { builds }
  /// Self-tests only: the seconds of sound (not silence) an engine rendering offline has put out so far.
  var renderedSoundForTest: Double { Double(sound.frames) / Self.playFormat.sampleRate }
  private let sound = SoundFrames()
  private var engine: AVAudioEngine?
  private var observer: (any NSObjectProtocol)?
  private var render: RenderLoop?
  private var feed: Feed?
  private var wantInput = false
  private var wantOutput = false
  private var voiceProcessing = false
  /// What voice processing did on the devices in use before, in this helper's life.
  private let memory = VoiceProcessingMemory()
  /// The input refused voice processing during this capture: it runs without it, and later rebuilds don't ask again.
  private var voiceProcessingRefused = false
  /// When an engine with voice processing last closed: the system sets the devices up again for a while after it.
  private var voiceProcessingClosed: ContinuousClock.Instant?
  private var built: Built?
  /// Counts the engines built: a configuration change is about the engine it was posted for, and one about an engine
  /// replaced since is ignored.
  private var builds = 0
  /// When a configuration change last rebuilt the engine: a new engine can move the device once more (a headset changing
  /// profile as its microphone opens), and that change restarts the engine instead of rebuilding it again.
  private var changeRebuilt: ContinuousClock.Instant?
  /// When the engine running now started (or restarted): a configuration change says how long it had run.
  private var startedAt: ContinuousClock.Instant?
  private var inputRate = 0.0

  struct Built: Equatable {
    var input: Bool
    var voiceProcessing: Bool
    var output: Bool
  }

  /// `manual`: no device at all. The engine renders offline to nowhere, as fast as it can, for the self-tests: nothing is
  /// played and the microphone is never opened (voice processing can't run that way either).
  init(manual: Bool = false) {
    self.manual = manual
  }

  /// Opens the microphone into `feed`. Returns the device's name and the input's sample rate.
  func openInput(_ feed: Feed, voiceProcessing: Bool) throws -> (device: String, rate: Double) {
    // The device's name first: its first lookup can be slow.
    let device = AVCaptureDevice.default(for: .audio)?.localizedName ?? "Microphone"
    self.feed = feed
    wantInput = true
    self.voiceProcessing = voiceProcessing
    voiceProcessingRefused = false
    do {
      try apply()
    } catch {
      closeInput()
      throw error
    }
    return (device, inputRate)
  }

  /// Whether the microphone's audio goes through the echo canceller whenever it is open: asked for, and not refused.
  var voiceProcessingOn: Bool { voiceProcessing && !voiceProcessingRefused }

  /// The microphone the engine takes now and the input's sample rate; nil while it takes none.
  var currentInput: (device: String, rate: Double)? {
    guard built?.input == true, inputRate > 0 else { return nil }
    return (AVCaptureDevice.default(for: .audio)?.localizedName ?? "Microphone", inputRate)
  }

  /// Closes the microphone and forgets its feed; the player nodes, if wanted, keep playing.
  func closeInput() {
    wantInput = false
    feed = nil
    try? apply()
  }

  /// A mute: the microphone really closed, the feed kept for `resumeInput`. Says on stderr which path it took.
  func suspendInput() throws {
    guard wantInput else { return }
    wantInput = false
    try apply()
    Diagnostics.log("mute: the engine restarted output-only, the input is closed")
  }

  /// An unmute: the microphone open again, into the feed it had.
  func resumeInput() throws {
    guard !wantInput, feed != nil else { return }
    wantInput = true
    do {
      try apply()
    } catch {
      wantInput = false
      throw error
    }
  }

  /// The player node will be needed: the next engine built has it, so the microphone's engine carries the voice from the
  /// start. Nothing is built yet.
  func reserveOutput() {
    wantOutput = true
  }

  /// When a scheduled buffer counts as heard: played back through the device, latency included. An engine rendering offline
  /// has no device to play through, and reports a buffer once it is rendered.
  var completionType: AVAudioPlayerNodeCompletionCallbackType { manual ? .dataRendered : .dataPlayedBack }

  var isOutputOpen: Bool { built?.output == true }
  /// The engine with the player nodes is running. The system stops it when the device changes rate or a headset switches
  /// profile, and says so only after: meanwhile it is not.
  var isOutputRunning: Bool { built?.output == true && engine?.isRunning == true }

  /// Makes sure an engine with the player nodes runs.
  func openOutput() throws {
    wantOutput = true
    try apply()
  }

  /// The player node is no longer wanted, without touching the running engine: the next change of the microphone's state
  /// builds without it.
  func dropOutputWish() {
    wantOutput = false
  }

  /// The player node is no longer needed: an engine that only played stops.
  func closeOutput() {
    wantOutput = false
    try? apply()
  }

  /// Self-tests only: a configuration change handled as if posted for the engine of build `build`.
  func configurationChangedForTest(build: Int) {
    reconfigure(build: build)
  }

  /// Self-tests only: tears the engine down and builds it again, as a mute or a configuration change would.
  func rebuildForTest() throws {
    teardown()
    try apply()
  }

  /// Self-tests only: the engine stops under what plays, as the system stops it when the device changes rate or a headset
  /// switches profile: on a thread of the system's, the configuration change posted after.
  func systemStopForTest() {
    guard let engine else { return }
    render?.stop()
    render = nil
    let stopped = EngineRef(engine)
    DispatchQueue.global().async {
      stopped.engine.stop()
      NotificationCenter.default.post(name: .AVAudioEngineConfigurationChange, object: stopped.engine)
    }
  }

  /// Stops everything.
  func shutdown() {
    wantInput = false
    wantOutput = false
    feed = nil
    teardown()
  }

  private func apply() throws {
    defer { voiceProcessingChanged?() }
    guard wantInput || wantOutput else {
      teardown()
      return
    }
    let target = Built(input: wantInput, voiceProcessing: wantInput && voiceProcessingOn, output: wantOutput)
    if built == target, engine != nil { return }
    let made: Built
    do {
      made = try memory.attempts(target, settling: { settling }, devices: target.voiceProcessing ? AudioDevice.defaultsKey() : nil, build: {
        teardown()
        try build($0)
      }, pause: { Thread.sleep(forTimeInterval: Self.settlePause) }, log: Diagnostics.log)
    } catch {
      teardown()
      throw error
    }
    if made.voiceProcessing != target.voiceProcessing { voiceProcessingRefused = true }
    if made.output { outputStarted?() }
  }

  /// Whether an engine with voice processing closed so lately that the system may still be setting the devices up again.
  private var settling: Bool { voiceProcessingClosed.map { ContinuousClock.now - $0 < Self.settleTime } ?? false }

  /// How long after an engine with voice processing closed one that won't start is worth trying again.
  nonisolated static let settleTime: Duration = .seconds(3)
  /// The pause between two such tries, in seconds, and how many are made at most: they span more than a second, where the
  /// devices of a MacBook Air settle in about 0.7 s.
  nonisolated static let settlePause = 0.15
  nonisolated static let settleTries = 8

  /// The engines tried for `target`, until one starts; what was built. With voice processing: as asked, then without it,
  /// for an input that refuses it (USB and aggregate devices among them): voice mode listens in half duplex then.
  ///
  /// Voice processing opens the microphone in a layout of its own (all the channels of a built-in one), and once its
  /// engine closes the system takes a moment to set the devices up again: an engine started meanwhile, the microphone's
  /// or the speaker's alone (a mute), fails to start (-10875), though nothing is wrong with it. So without voice
  /// processing the start is tried again, after a `pause`, while the devices are `settling`, asked after each failure:
  /// the build itself closes the engine before it. Otherwise a failure is the caller's at once. `refused` is called when
  /// voice processing is, whatever comes of the microphone without it.
  static func attempts(_ target: Built, settling: () -> Bool, refused: () -> Void = {}, build: (Built) throws -> Void, pause: () -> Void,
                       log: (String) -> Void) throws -> Built {
    var plain = target
    if target.voiceProcessing {
      do {
        try build(target)
        return target
      } catch {
        log("voice processing: \(error)")
        log("voice processing refused, the microphone opens without it")
        refused()
        plain.voiceProcessing = false
      }
    }
    var tried = 1
    while true {
      do {
        try build(plain)
        if tried > 1 { log("the devices settled: the engine started at try \(tried)") }
        return plain
      } catch {
        guard tried < settleTries, target.voiceProcessing || settling() else { throw error }
        tried += 1
        pause()
      }
    }
  }

  private func build(_ target: Built) throws {
    let engine = AVAudioEngine()
    self.engine = engine
    builds += 1
    let current = builds
    // Recorded first: whatever fails below, teardown knows what was attached.
    built = target
    inputRate = 0
    if failBuild { throw CaptureError(description: "the audio engine did not build (self-test)") }
    // With voice processing, a failure names its step, the devices and the engine's formats.
    func failed(_ step: String, _ error: any Error) -> any Error {
      target.voiceProcessing ? Self.voiceProcessingFailure(step, error, engine, output: target.output) : error
    }
    if target.input, let feed {
      if target.voiceProcessing {
        let input = engine.inputNode
        do { try input.setVoiceProcessingEnabled(true) } catch { throw failed("enabling it", error) }
        // As little ducking of the music or video that plays meanwhile as macOS allows.
        input.voiceProcessingOtherAudioDuckingConfiguration = AVAudioVoiceProcessingOtherAudioDuckingConfiguration(
          enableAdvancedDucking: false, duckingLevel: .min)
      }
      do { inputRate = try installTap(on: engine, feed) } catch { throw failed("the microphone's tap", error) }
    }
    if target.output {
      for node in [player, cuePlayer] {
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: Self.playFormat)
      }
      // Voice processing starts only with both its client sides at one rate, and the engine gives the speaker's its own
      // (44100 Hz) whatever the microphone's.
      if target.voiceProcessing,
        let format = VoiceProcessingFormats.speaker(engine.outputNode.inputFormat(forBus: 0), matching: engine.inputNode.outputFormat(forBus: 0)) {
        engine.connect(engine.mainMixerNode, to: engine.outputNode, format: format)
      }
    }
    if manual {
      try engine.enableManualRenderingMode(.offline, format: Self.playFormat, maximumFrameCount: 4096)
    }
    observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.reconfigure(build: current) }
    }
    engine.prepare()
    do {
      try engine.start()
    } catch {
      if target.voiceProcessing { throw failed("starting the engine", error) }
      throw CaptureError(description: target.input
        ? "the microphone did not start: \(error.localizedDescription)"
        : "the audio output did not start: \(error.localizedDescription)")
    }
    startedAt = ContinuousClock.now
    if manual { render = RenderLoop(engine, sound: sound) }
  }

  /// A voice-processing build's failure at `step`, with the default devices and the engine's formats as they are now.
  private static func voiceProcessingFailure(_ step: String, _ error: any Error, _ engine: AVAudioEngine, output: Bool) -> VoiceProcessingFailure {
    let input = engine.inputNode
    let report = VoiceProcessingFailure.report(
      input: AudioDevice.systemDefault(input: true), output: AudioDevice.systemDefault(input: false),
      micHardware: input.inputFormat(forBus: 0), micClient: input.outputFormat(forBus: 0),
      speakerClient: output ? engine.outputNode.inputFormat(forBus: 0) : nil, speakerHardware: output ? engine.outputNode.outputFormat(forBus: 0) : nil)
    return VoiceProcessingFailure(step: step, error: error, report: report)
  }

  private func teardown() {
    render?.stop()
    render = nil
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    if let engine {
      engine.stop()
      if built?.input == true { engine.inputNode.removeTap(onBus: 0) }
      if built?.output == true {
        for node in [player, cuePlayer] where node.engine === engine {
          node.stop()
          engine.detach(node)
        }
      }
    }
    if built?.voiceProcessing == true { voiceProcessingClosed = ContinuousClock.now }
    engine = nil
    built = nil
  }

  private func installTap(on engine: AVAudioEngine, _ feed: Feed) throws -> Double {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else { throw CaptureError(description: "no microphone") }
    input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.tap(feed))
    return format.sampleRate
  }

  /// The tap's block, made outside the main actor: it runs on an audio thread.
  private nonisolated static func tap(_ feed: Feed) -> AVAudioNodeTapBlock {
    { buffer, _ in feed.push(buffer) }
  }

  /// The input's format changed under the engine (AirPods switch profile and rate when their mic opens; a device is
  /// plugged or unplugged) and the engine stopped: the tap is installed again with the new format (the feed makes a new
  /// converter) and the engine restarted. With voice processing on, input and output are one unit set up when the engine
  /// is made, so the engine is built again instead, the way a start builds it (at most once in 2 s); so is one whose
  /// input refused voice processing, which asks for it again (the device that refused it may be gone; the same devices
  /// answer from `VoiceProcessingMemory`, with no new try). A change about an
  /// engine already replaced (by a mute, an unmute) is not about this one: nothing happens.
  private func reconfigure(build: Int) {
    guard build == builds, let engine, let built else { return }
    let recently = changeRebuilt.map { ContinuousClock.now - $0 < .seconds(2) } ?? false
    let askAgain = built.input && voiceProcessing && voiceProcessingRefused
    let rebuild = (built.voiceProcessing || askAgain || rebuildOnChangeForTest) && !recently
    let ran = startedAt.map { Int((ContinuousClock.now - $0) / .milliseconds(1)) } ?? 0
    Diagnostics.log("configuration change \(ran) ms after the engine started: \(rebuild ? "it is built again" : "it restarts")")
    if rebuild {
      changeRebuilt = ContinuousClock.now
      if askAgain { voiceProcessingRefused = false }
      do {
        teardown()
        try apply()
        restarted?()
      } catch {
        teardown()
        lost?(built.input ? "the microphone stopped: \(error)" : "the audio output stopped: \(error)")
      }
      return
    }
    do {
      if built.input, let feed {
        engine.inputNode.removeTap(onBus: 0)
        inputRate = try installTap(on: engine, feed)
      }
      engine.prepare()
      try engine.start()
      startedAt = ContinuousClock.now
      if manual {
        render?.stop()
        render = RenderLoop(engine, sound: sound)
      }
      if built.output { outputStarted?() }
      restarted?()
    } catch {
      teardown()
      lost?(built.input ? "the microphone stopped: \(error)" : "the audio output stopped: \(error)")
    }
  }
}

/// Pulls a manual-rendering engine's output as fast as it goes, on a thread of its own, until stopped, counting the
/// frames of sound it puts out in `sound`. `stop()` returns once the thread is done, so the engine is never stopped in the
/// middle of a render.
private final class RenderLoop: @unchecked Sendable {
  private let stopped = StopFlag()
  private let done = DispatchSemaphore(value: 0)

  init(_ engine: AVAudioEngine, sound: SoundFrames) {
    let flag = stopped
    let done = done
    let box = EngineRef(engine)
    Thread.detachNewThread {
      defer { done.signal() }
      let e = box.engine
      guard let buffer = AVAudioPCMBuffer(pcmFormat: e.manualRenderingFormat, frameCapacity: e.manualRenderingMaximumFrameCount) else { return }
      while !flag.isSet {
        let status = try? e.renderOffline(buffer.frameCapacity, to: buffer)
        if status == .error || status == nil { return }
        if status == .success, let samples = buffer.floatChannelData?[0] {
          sound.add((0..<Int(buffer.frameLength)).reduce(0) { abs(samples[$1]) > 1e-4 ? $0 + 1 : $0 })
        }
        Thread.sleep(forTimeInterval: 0.002)
      }
    }
  }

  func stop() {
    stopped.set()
    done.wait()
  }
}

/// The pairs of default devices that refused voice processing while this helper runs: a pair that refuses it refuses it
/// every time, at the cost of a second or so at every start of voice mode, so on it the microphone opens without it at
/// once. Other devices are asked as usual; devices that could not be named are never remembered. The memory lasts as
/// long as the helper, which quits some minutes after its last use (or with Atelier, when its engines stay loaded): a
/// refusal that would not have happened again costs the echo canceller on those devices until then.
@MainActor
final class VoiceProcessingMemory {
  private var refused: Set<String> = []

  /// `AudioHost.attempts` on `devices` (`AudioDevice.defaultsKey()`), after what they did before.
  func attempts(_ target: AudioHost.Built, settling: () -> Bool, devices: String?, build: (AudioHost.Built) throws -> Void, pause: () -> Void,
                log: (String) -> Void) throws -> AudioHost.Built {
    if target.voiceProcessing, let devices, refused.contains(devices) {
      var plain = target
      plain.voiceProcessing = false
      log("voice processing refused before by these devices, the microphone opens without it")
      return try AudioHost.attempts(plain, settling: settling, build: build, pause: pause, log: log)
    }
    // Remembered even when the microphone then fails without it too: the next start doesn't go through the refusal again.
    return try AudioHost.attempts(target, settling: settling, refused: { if let devices { refused.insert(devices) } },
                                  build: build, pause: pause, log: log)
  }
}

/// An engine handed to another thread.
private final class EngineRef: @unchecked Sendable {
  let engine: AVAudioEngine
  init(_ engine: AVAudioEngine) { self.engine = engine }
}

/// Frames of sound rendered offline, counted on the render thread and read on the main actor.
final class SoundFrames: @unchecked Sendable {
  private let lock = NSLock()
  private var count = 0
  var frames: Int { lock.withLock { count } }
  func add(_ n: Int) { lock.withLock { count += n } }
}

final class StopFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var value = false
  var isSet: Bool { lock.withLock { value } }
  func set() { lock.withLock { value = true } }
}

/// Diagnostics go to stderr: stdout is the protocol's alone.
enum Diagnostics {
  static func log(_ line: String) {
    FileHandle.standardError.write(Data("atelier-speech: \(line)\n".utf8))
  }
}

/// The microphone, through the audio engine's input node.
@MainActor
final class MicCapture: AudioSource {
  private let host: AudioHost
  /// Voice processing asked for (voice mode); the input may refuse it.
  private let wantsVoiceProcessing: Bool

  init(host: AudioHost, voiceProcessing: Bool = false) {
    self.host = host
    wantsVoiceProcessing = voiceProcessing
  }

  func start(into feed: Feed) throws -> (device: String, rate: Double) {
    try host.openInput(feed, voiceProcessing: wantsVoiceProcessing)
  }

  func stop() {
    host.closeInput()
  }

  func suspend() throws { try host.suspendInput() }
  func resume() throws { try host.resumeInput() }
  var voiceProcessing: Bool { host.voiceProcessingOn }
  var current: (device: String, rate: Double)? { host.currentInput }
}
