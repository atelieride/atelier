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

extension SelfTest {
  static let voiceUsage = "usage: atelier-speech --selftest-voice <audio file> --locale <id> [--words w1,w2] | --selftest-voice --play <ms> [--rate <hz>]"

  /// Voice mode with no audio hardware. With a file: prepare, a voice-mode start on the file (end of utterance 500/800
  /// ms, no voice processing), the silence after it that ends the last utterance, then stop. With --play: that many ms
  /// of PCM silence through Playback on an engine that renders offline to nowhere. Exit status 0 when every step went
  /// through.
  static func runVoice(_ args: [String]) async -> Int32 {
    var file: String?
    var locale: String?
    var words: [String] = []
    var playMs: Int?
    var say: String?
    var rebuildAfter: Int?
    var failBuild = false
    var book = false
    var rate = 24000
    var i = 1
    if args.count > 1, !args[1].hasPrefix("--") {
      file = args[1]
      i = 2
    }
    while i < args.count {
      let value = i + 1 < args.count ? args[i + 1] : nil
      switch args[i] {
      case "--locale": locale = value
      case "--words": words = (value ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
      case "--play": playMs = Int(value ?? "")
      case "--say": say = value
      case "--rebuild-after": rebuildAfter = Int(value ?? "")
      case "--book":
        book = true
        i += 1
        continue
      case "--fail-build":
        failBuild = true
        i += 1
        continue
      case "--rate": rate = Int(value ?? "") ?? 0
      default:
        FileHandle.standardError.write(Data("\(voiceUsage)\n".utf8))
        return 64
      }
      i += 2
    }
    if book, file == nil { return bookCases() }
    if let playMs, file == nil, (1...10_000).contains(playMs), Bounds.rates.contains(rate) {
      return await playSilence(ms: playMs, rate: rate, failBuild: failBuild)
    }
    if let say, file == nil, playMs == nil {
      return await saySentence(say, rebuildAfter: rebuildAfter)
    }
    guard let file, let locale, playMs == nil else {
      FileHandle.standardError.write(Data("\(voiceUsage)\n".utf8))
      return 64
    }
    let recognizer = Recognizer(out: .shared, host: AudioHost(manual: true))
    guard await recognizer.prepare(locale, words: Array(words.prefix(Bounds.words)).map { Bounds.prefix($0, Bounds.word) }) else { return 1 }
    let source = FileSource(URL(fileURLWithPath: file), trailingSilence: 2)
    var request = Start()
    request.mode = .voice
    guard await recognizer.start(needsMic: false, voice: request, { source }) else { return 1 }
    await source.played()
    // The silence after the file has run: the end of its last utterance was the timer's to find.
    try? await Task.sleep(for: .milliseconds(300))
    await recognizer.stop()
    await recognizer.shutdown()
    return 0
  }

  /// `ms` of silence as PCM, in chunks of 100 ms, through Playback on a manual-rendering host.
  private static func playSilence(ms: Int, rate: Int, failBuild: Bool) async -> Int32 {
    let host = AudioHost(manual: true)
    host.failBuild = failBuild
    let playback = Playback(host: host, out: .shared)
    let chunk = Data(count: rate / 10 * 2)
    for _ in 0..<max(1, ms / 100) { playback.handle(.play(id: "selftest", pcm: chunk, rate: rate)) }
    playback.handle(.playEnd(id: "selftest"))
    let deadline = ContinuousClock.now + .seconds(10)
    while !playback.isIdle, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
    host.shutdown()
    return playback.isIdle ? 0 : 1
  }

  /// UtteranceBook on synthetic results, no audio at all: one JSON line per case with the utterances' texts in order.
  private static func bookCases() -> Int32 {
    func emit(_ name: String, _ texts: [String]) {
      let data = (try? JSONSerialization.data(withJSONObject: ["case": name, "utterances": texts], options: [.sortedKeys])) ?? Data()
      Output.shared.line(String(decoding: data, as: UTF8.self))
    }
    // The normal path: volatile words, their final, the silence, then a second utterance.
    var book = UtteranceBook()
    book.volatile("hello there", start: 0, end: 1.5)
    book.final("hello there", start: 0, end: 1.7)
    let first = book.close(boundary: 1.2)
    book.volatile("next one", start: 1.7, end: 3)
    book.final("next one", start: 1.7, end: 3.2)
    emit("normal", [first, book.close(boundary: 3.0)])

    // The silence ends the utterance before its final arrives, the person speaks again, then the late final lands: the
    // words are in the first utterance only, and the second utterance's volatile words stay.
    book = UtteranceBook()
    book.volatile("hello there", start: 0, end: 1.5)
    let one = book.close(boundary: 1.2)
    book.volatile("next one", start: 1.7, end: 3)
    book.final("hello there", start: 0, end: 1.7)
    emit("late-final", [one, book.close(boundary: 3.0)])

    // The final is already there when the utterance closes, with the volatile words it settled still showing: once.
    book = UtteranceBook()
    book.volatile("hello", start: 0, end: 1)
    book.final("hello", start: 0, end: 1)
    book.volatile("there", start: 1, end: 1.5)
    let both = book.close(boundary: 1.2)
    book.volatile("next one", start: 1.7, end: 3)
    emit("final-present", [both, book.close(boundary: 3.0)])

    // A final that starts after the boundary belongs to the next utterance.
    book = UtteranceBook()
    book.volatile("hello", start: 0, end: 1)
    book.final("hello", start: 0, end: 1)
    book.final("second", start: 2, end: 3)
    let a = book.close(boundary: 1.2)
    emit("next-final", [a, book.close(boundary: 3.0)])
    return 0
  }

  /// `text` in the system voice rendered to a null output, the engine rebuilt `rebuildAfter` ms in when asked. Reports the
  /// seconds of audio it rendered on stderr.
  private static func saySentence(_ text: String, rebuildAfter: Int?) async -> Int32 {
    let host = AudioHost(manual: true)
    let playback = Playback(host: host, out: .shared)
    playback.handle(.say(id: "selftest", text: text, voice: ""))
    let started = ContinuousClock.now
    var rebuilt = rebuildAfter == nil
    while ContinuousClock.now - started < .seconds(30) {
      try? await Task.sleep(for: .milliseconds(10))
      if !rebuilt, let rebuildAfter, ContinuousClock.now - started > .milliseconds(rebuildAfter) {
        rebuilt = true
        do { try host.rebuildForTest() } catch { return 1 }
      }
      if playback.isIdle, playback.scheduledSeconds > 0 { break }
    }
    Diagnostics.log("rendered \(playback.scheduledSeconds) s")
    host.shutdown()
    return playback.isIdle ? 0 : 1
  }
}

/// An audio file in place of the microphone, played on a thread of its own at real-time pace.
@MainActor
final class FileSource: AudioSource {
  private let url: URL
  private let player = FilePlayer()
  private var done: AsyncStream<Void>?
  private let trailingSilence: Int

  /// `trailingSilence`: seconds of digital silence fed after the file ends, as a live microphone keeps feeding when
  /// nobody speaks.
  init(_ url: URL, trailingSilence: Int = 0) {
    self.url = url
    self.trailingSilence = trailingSilence
  }

  func start(into feed: Feed) throws -> (device: String, rate: Double) {
    let file = try AVAudioFile(forReading: url)
    let rate = file.processingFormat.sampleRate
    let (stream, finished) = AsyncStream<Void>.makeStream()
    done = stream
    let player = self.player
    let reader = Reader(file)
    let silence = trailingSilence
    Thread.detachNewThread {
      player.play(reader, into: feed, trailingSilence: silence)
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

  func play(_ reader: Reader, into feed: Feed, trailingSilence: Int = 0) {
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
    for _ in 0..<(trailingSilence * 10) where !stopped.isSet {
      guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else { return }
      buffer.frameLength = chunk
      for channel in 0..<Int(format.channelCount) { buffer.floatChannelData?[channel].update(repeating: 0, count: Int(chunk)) }
      feed.push(buffer)
      Thread.sleep(forTimeInterval: Double(chunk) / format.sampleRate)
    }
  }
}

private final class Flag: @unchecked Sendable {
  private let lock = NSLock()
  private var value = false
  var isSet: Bool { lock.withLock { value } }
  func set() { lock.withLock { value = true } }
}
