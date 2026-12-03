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
}

extension AudioSource {
  func suspend() throws {}
  func resume() throws {}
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
final class Feed: @unchecked Sendable {
  private let lock = NSLock()
  private let format: AVAudioFormat
  private let input: AsyncStream<AnalyzerInput>.Continuation
  private let out: Output
  private let broken: @Sendable (String) -> Void
  private var isOpen = false
  private var levelsOn = false
  private var energy: (@Sendable (Double) -> Void)?
  private var converter: AVAudioConverter?
  private var converterFormat: AVAudioFormat?
  private var frames: AVAudioFramePosition = 0
  private var levelSum: Float = 0
  private var levelCount = 0
  /// Level events per second of audio, whatever size the buffers come in (macOS taps often hand over 100 ms at once).
  private static let levelsPerSecond = 15.0

  /// `broken` is called once, from an audio thread, when a buffer can't be converted: capture is then useless.
  init(format: AVAudioFormat, input: AsyncStream<AnalyzerInput>.Continuation, out: Output, broken: @escaping @Sendable (String) -> Void) {
    self.format = format
    self.input = input
    self.out = out
    self.broken = broken
  }

  /// `energy` gets the RMS (dB) of each window of 1/15 s, from an audio thread, under the feed's lock: it must be quick
  /// and must not call back into the feed. Voice mode finds the start and the end of speech with it.
  func onEnergy(_ energy: (@Sendable (Double) -> Void)?) {
    lock.withLock { self.energy = energy }
  }

  func open() {
    lock.withLock {
      isOpen = true
      levelsOn = false
      levelSum = 0
      levelCount = 0
    }
  }

  /// Runs `send` (the `mic` and `listening` events) with no buffer in between, then lets `level` events through.
  func announce(_ send: () -> Void) {
    lock.withLock {
      send()
      levelsOn = true
    }
  }

  func close() {
    lock.withLock {
      isOpen = false
      levelsOn = false
    }
  }

  /// The end of all the audio given to the analyzer so far, on its own timeline (results' ranges are on it too).
  var fedTime: CMTime {
    lock.withLock { CMTime(value: CMTimeValue(frames), timescale: CMTimeScale(format.sampleRate)) }
  }

  func push(_ buffer: AVAudioPCMBuffer) {
    lock.lock()
    defer { lock.unlock() }
    guard isOpen, buffer.frameLength > 0 else { return }
    measure(buffer)
    if converterFormat != buffer.format {
      converter = AVAudioConverter(from: buffer.format, to: format)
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
    frames += AVAudioFramePosition(converted.frameLength)
    input.yield(AnalyzerInput(buffer: converted))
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

/// A buffer handed to the converter exactly once: a converter asks for more input until told there is none for now.
final class Given: @unchecked Sendable {
  private var buffer: AVAudioPCMBuffer?
  init(_ buffer: AVAudioPCMBuffer) { self.buffer = buffer }
  func take() -> AVAudioPCMBuffer? {
    defer { buffer = nil }
    return buffer
  }
}

/// The audio engine, one for everything that touches the audio hardware: the microphone's tap and the player node that
/// plays Atelier's voice. Voice processing's echo canceller works only when the voice it must remove goes through the
/// same engine as the microphone, so capture and playback share this one.
///
/// What the engine is built from is `wantInput` (the tap), `voiceProcessing` and `wantOutput` (the player node);
/// `apply()` builds it when that changed and leaves a running engine alone otherwise. An engine with no input and no
/// output is not kept at all, so dictation (input only) opens exactly what it did before playback existed.
///
/// A mute closes the microphone for real, which an engine that keeps running cannot do: its input stays open for as
/// long as it runs, tap or not, and with voice processing the input and output are one unit. So muting rebuilds the
/// engine without an input, output-only (a short gap in what plays, which playback covers by playing its unfinished
/// buffers again); unmuting rebuilds it with the input.
@MainActor
final class AudioHost {
  /// What the player node plays and the mixer takes: chunks at any rate are converted to this one.
  nonisolated static let playFormat = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1)!

  let player = AVAudioPlayerNode()
  /// Called after a configuration change was recovered (capture goes on).
  var restarted: (@MainActor () -> Void)?
  /// Called when the engine could not be recovered.
  var lost: (@MainActor (String) -> Void)?
  /// Called each time an engine with the player node has started, so playback can resume on it.
  var outputStarted: (@MainActor () -> Void)?

  private let manual: Bool
  /// Self-tests only: the next builds fail right after the engine is made, before anything is attached.
  var failBuild = false
  private var engine: AVAudioEngine?
  private var observer: (any NSObjectProtocol)?
  private var render: RenderLoop?
  private var feed: Feed?
  private var wantInput = false
  private var wantOutput = false
  private var voiceProcessing = false
  private var built: Built?
  private var inputRate = 0.0

  private struct Built: Equatable {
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
    do {
      try apply()
    } catch {
      closeInput()
      throw error
    }
    return (device, inputRate)
  }

  /// Closes the microphone and forgets its feed; the player node, if wanted, keeps playing.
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

  /// Makes sure an engine with the player node runs.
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

  /// Self-tests only: tears the engine down and builds it again, as a mute or a configuration change would.
  func rebuildForTest() throws {
    teardown()
    try apply()
  }

  /// Stops everything.
  func shutdown() {
    wantInput = false
    wantOutput = false
    feed = nil
    teardown()
  }

  private func apply() throws {
    guard wantInput || wantOutput else {
      teardown()
      return
    }
    let target = Built(input: wantInput, voiceProcessing: wantInput && voiceProcessing, output: wantOutput)
    if built == target, engine != nil { return }
    teardown()
    do {
      try build(target)
    } catch {
      teardown()
      throw error
    }
    if target.output { outputStarted?() }
  }

  private func build(_ target: Built) throws {
    let engine = AVAudioEngine()
    self.engine = engine
    // Recorded first: whatever fails below, teardown knows what was attached.
    built = target
    inputRate = 0
    if failBuild { throw CaptureError(description: "the audio engine did not build (self-test)") }
    if target.input, let feed {
      if target.voiceProcessing {
        let input = engine.inputNode
        try input.setVoiceProcessingEnabled(true)
        // As little ducking of the music or video that plays meanwhile as macOS allows.
        input.voiceProcessingOtherAudioDuckingConfiguration = AVAudioVoiceProcessingOtherAudioDuckingConfiguration(
          enableAdvancedDucking: false, duckingLevel: .min)
      }
      inputRate = try installTap(on: engine, feed)
    }
    if target.output {
      engine.attach(player)
      engine.connect(player, to: engine.mainMixerNode, format: Self.playFormat)
    }
    if manual {
      try engine.enableManualRenderingMode(.offline, format: Self.playFormat, maximumFrameCount: 4096)
    }
    observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.reconfigure() }
    }
    engine.prepare()
    do {
      try engine.start()
    } catch {
      throw CaptureError(description: target.input
        ? "the microphone did not start: \(error.localizedDescription)"
        : "the audio output did not start: \(error.localizedDescription)")
    }
    if manual { render = RenderLoop(engine) }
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
        if player.engine === engine {
          player.stop()
          engine.detach(player)
        }
      }
    }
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
  /// converter) and the engine restarted.
  private func reconfigure() {
    guard let engine, let built else { return }
    do {
      if built.input, let feed {
        engine.inputNode.removeTap(onBus: 0)
        inputRate = try installTap(on: engine, feed)
      }
      engine.prepare()
      try engine.start()
      if built.output { outputStarted?() }
      restarted?()
    } catch {
      teardown()
      lost?(built.input ? "the microphone stopped: \(error)" : "the audio output stopped: \(error)")
    }
  }
}

/// Pulls a manual-rendering engine's output as fast as it goes, on a thread of its own, until stopped. `stop()` returns
/// once the thread is done, so the engine is never stopped in the middle of a render.
private final class RenderLoop: @unchecked Sendable {
  private let stopped = StopFlag()
  private let done = DispatchSemaphore(value: 0)

  init(_ engine: AVAudioEngine) {
    let flag = stopped
    let done = done
    let box = Box(engine)
    Thread.detachNewThread {
      defer { done.signal() }
      let e = box.engine
      guard let buffer = AVAudioPCMBuffer(pcmFormat: e.manualRenderingFormat, frameCapacity: e.manualRenderingMaximumFrameCount) else { return }
      while !flag.isSet {
        let status = try? e.renderOffline(buffer.frameCapacity, to: buffer)
        if status == .error || status == nil { return }
        Thread.sleep(forTimeInterval: 0.002)
      }
    }
  }

  func stop() {
    stopped.set()
    done.wait()
  }

  private final class Box: @unchecked Sendable {
    let engine: AVAudioEngine
    init(_ engine: AVAudioEngine) { self.engine = engine }
  }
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
  private let voiceProcessing: Bool

  init(host: AudioHost, voiceProcessing: Bool = false) {
    self.host = host
    self.voiceProcessing = voiceProcessing
  }

  func start(into feed: Feed) throws -> (device: String, rate: Double) {
    try host.openInput(feed, voiceProcessing: voiceProcessing)
  }

  func stop() {
    host.closeInput()
  }

  func suspend() throws { try host.suspendInput() }
  func resume() throws { try host.resumeInput() }
}
