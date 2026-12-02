// --selftest: a dictation of an audio file instead of the microphone. The file is played into the same Feed the mic's
// tap uses, at real-time pace and in ~100 ms buffers like a live capture, so prepare, start, the results and stop's
// finalize all run as they do live; it prints the same event lines. The microphone is never opened.
import AVFoundation
import Foundation

@MainActor
enum SelfTest {
  static let usage = "usage: atelier-speech --selftest <audio file> --locale <id> [--words w1,w2] [--runs n] [--cancel-first] [--announce-delay ms]"

  /// Runs prepare, then `runs` times start + stop on the file (the first one ended by cancel with --cancel-first).
  /// --announce-delay holds the main actor that long between the file's start and `mic`/`listening`, as a slow
  /// device lookup would, while the file already plays. The exit status: 0 when every step went through.
  static func run(_ args: [String]) async -> Int32 {
    var file: String?
    var locale: String?
    var words: [String] = []
    var runs = 1
    var cancelFirst = false
    var announceDelay = 0
    var i = 0
    while i < args.count {
      let value = i + 1 < args.count ? args[i + 1] : nil
      switch args[i] {
      case "--selftest": file = value
      case "--locale": locale = value
      case "--words": words = (value ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
      case "--runs": runs = Int(value ?? "") ?? 0
      case "--announce-delay": announceDelay = Int(value ?? "") ?? -1
      case "--cancel-first":
        cancelFirst = true
        i += 1
        continue
      default:
        FileHandle.standardError.write(Data("\(usage)\n".utf8))
        return 64
      }
      i += 2
    }
    guard let file, let locale, (1...5).contains(runs), (0...2000).contains(announceDelay) else {
      FileHandle.standardError.write(Data("\(usage)\n".utf8))
      return 64
    }
    let url = URL(fileURLWithPath: file)
    let recognizer = Recognizer(out: .shared)
    guard await recognizer.prepare(locale, words: Array(words.prefix(Bounds.words)).map { Bounds.prefix($0, Bounds.word) }) else { return 1 }
    for run in 0..<runs {
      let source = FileSource(url)
      let hold = { if announceDelay > 0 { Thread.sleep(forTimeInterval: Double(announceDelay) / 1000) } }
      guard await recognizer.start(needsMic: false, beforeAnnounce: hold, { source }) else { return 1 }
      await source.played()
      if run == 0, cancelFirst { await recognizer.cancel() } else { await recognizer.stop() }
    }
    await recognizer.shutdown()
    return 0
  }
}

/// An audio file in place of the microphone, played on a thread of its own at real-time pace.
@MainActor
final class FileSource: AudioSource {
  private let url: URL
  private let player = FilePlayer()
  private var done: AsyncStream<Void>?

  init(_ url: URL) {
    self.url = url
  }

  func start(into feed: Feed) throws -> (device: String, rate: Double) {
    let file = try AVAudioFile(forReading: url)
    let rate = file.processingFormat.sampleRate
    let (stream, finished) = AsyncStream<Void>.makeStream()
    done = stream
    let player = self.player
    let reader = Reader(file)
    Thread.detachNewThread {
      player.play(reader, into: feed)
      finished.finish()
    }
    return (url.lastPathComponent, rate)
  }

  func stop() {
    player.stop()
  }

  /// Returns once the whole file has gone into the feed (or the source was stopped).
  func played() async {
    guard let done else { return }
    for await _ in done {}
  }
}

/// The file, handed to the player's thread.
private final class Reader: @unchecked Sendable {
  let file: AVAudioFile
  init(_ file: AVAudioFile) { self.file = file }
}

private final class FilePlayer: Sendable {
  private let stopped = Flag()

  func stop() { stopped.set() }

  func play(_ reader: Reader, into feed: Feed) {
    let file = reader.file
    let format = file.processingFormat
    let chunk = AVAudioFrameCount(format.sampleRate / 10)
    while !stopped.isSet, file.framePosition < file.length {
      guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else { return }
      do { try file.read(into: buffer, frameCount: chunk) } catch { return }
      if buffer.frameLength == 0 { return }
      feed.push(buffer)
      Thread.sleep(forTimeInterval: Double(buffer.frameLength) / format.sampleRate)
    }
  }
}

private final class Flag: @unchecked Sendable {
  private let lock = NSLock()
  private var value = false
  var isSet: Bool { lock.withLock { value } }
  func set() { lock.withLock { value = true } }
}
