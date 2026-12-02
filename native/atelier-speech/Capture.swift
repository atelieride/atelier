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
        out.send(.level(db: Double(10 * log10(max(levelSum / Float(levelCount), 1e-16)))))
        levelSum = 0
        levelCount = 0
      }
    }
  }
}

/// A buffer handed to the converter exactly once: a converter asks for more input until told there is none for now.
private final class Given: @unchecked Sendable {
  private var buffer: AVAudioPCMBuffer?
  init(_ buffer: AVAudioPCMBuffer) { self.buffer = buffer }
  func take() -> AVAudioPCMBuffer? {
    defer { buffer = nil }
    return buffer
  }
}

/// The microphone, through AVAudioEngine's input node. When the input's format changes under it (AirPods switch
/// profile and rate when their mic opens; a device is plugged or unplugged), the engine stops: the tap is installed
/// again with the new format (the feed makes a new converter) and the engine restarted.
@MainActor
final class MicCapture: AudioSource {
  private let engine = AVAudioEngine()
  private var feed: Feed?
  private var observer: (any NSObjectProtocol)?
  private let restarted: @MainActor () -> Void
  private let lost: @MainActor (String) -> Void

  init(restarted: @escaping @MainActor () -> Void, lost: @escaping @MainActor (String) -> Void) {
    self.restarted = restarted
    self.lost = lost
  }

  /// Everything that can take a while or must not miss an event happens before the engine starts: the device's name
  /// (its first lookup can be slow) and the configuration-change observer (a change during the start is caught).
  func start(into feed: Feed) throws -> (device: String, rate: Double) {
    self.feed = feed
    let device = AVCaptureDevice.default(for: .audio)?.localizedName ?? "Microphone"
    let format = try installTap(feed)
    observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.reconfigure() }
    }
    engine.prepare()
    do {
      try engine.start()
    } catch {
      stop()
      throw CaptureError(description: "the microphone did not start: \(error.localizedDescription)")
    }
    return (device, format.sampleRate)
  }

  func stop() {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    feed = nil
  }

  private func installTap(_ feed: Feed) throws -> AVAudioFormat {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else { throw CaptureError(description: "no microphone") }
    input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.tap(feed))
    return format
  }

  /// The tap's block, made outside the main actor: it runs on an audio thread.
  private nonisolated static func tap(_ feed: Feed) -> AVAudioNodeTapBlock {
    { buffer, _ in feed.push(buffer) }
  }

  private func reconfigure() {
    guard let feed else { return }
    engine.inputNode.removeTap(onBus: 0)
    do {
      _ = try installTap(feed)
      engine.prepare()
      try engine.start()
      restarted()
    } catch {
      stop()
      lost("the microphone stopped: \(error)")
    }
  }
}
