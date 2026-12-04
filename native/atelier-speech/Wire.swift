// The helper's protocol with Atelier: one JSON object per line, commands on stdin, events on stdout. It mirrors
// src/shared/speech/protocol.ts field for field, with the same bounds: a command outside them is refused, and an event
// is cut to them before it goes out, so Atelier never drops a line it could have read.
import Foundation

/// What `--version` prints, the version of this protocol: the packaged-app check compares it with Atelier's own.
let protocolVersion = 1

/// A message from Atelier.
enum Command: Equatable {
  case prepare(locale: String, words: [String])
  case start(Start)
  case context(words: [String])
  case stop
  case cancel
  case assets(locale: String)
  case installAssets(locale: String)
  /// `send`: the release of hold-to-talk, which ends the sentence in progress and sends it; a plain mute drops it.
  case mute(send: Bool)
  case unmute
  /// 16-bit signed little-endian mono PCM, already base64-decoded. `cue`: a short sound played on a lane of its own.
  case play(id: String, pcm: Data, rate: Int, cue: Bool)
  case playEnd(id: String)
  case stopPlayback
  case say(id: String, text: String, voice: String)
  case voices
  case quit
}

/// What a `start` asks for: dictation (words as `final`) or voice (each sentence as an `utterance`, echo-cancelled).
struct Start: Equatable {
  enum Mode: String { case dictation, voice }
  /// Silence, in ms, that ends an utterance: `min` when the words so far end a sentence or a question, `max` otherwise,
  /// and `hang` when their last word is one of `trailing`, a word that leaves a sentence hanging ("che", "and"): the
  /// person is thinking of how to go on.
  struct EndOfUtterance: Equatable {
    var min: Int
    var max: Int
    var hang: Int?
    var trailing: Set<String> = []

    /// A hanging word as a start may name one: lowercase letters and apostrophes, 1 to `Bounds.trailingWord` long.
    static func isWord(_ s: String) -> Bool {
      (1...Bounds.trailingWord).contains(Bounds.length(s)) && s.allSatisfy { $0 == "'" || ($0.isLetter && $0.isLowercase) }
    }
  }
  var mode: Mode = .dictation
  var voiceProcessing = false
  var eou = EndOfUtterance(min: 500, max: 800)
}

enum AssetState: String {
  case installed, supported, unsupported, installing
}

enum ErrorCode: String {
  case micDenied = "mic-denied"
  case micLost = "mic-lost"
  case localeUnsupported = "locale-unsupported"
  case assetsMissing = "assets-missing"
  case busy
  case `internal`
}

enum MuteSource: String {
  case app, system
}

struct VoiceInfo: Equatable {
  var id: String
  var name: String
  var lang: String
}

/// A message to Atelier.
enum Event {
  case ready(locale: String)
  case listening
  /// `voiceProcessing`: in voice mode, whether the echo canceller is on (nil in dictation).
  case mic(device: String, rate: Double, voiceProcessing: Bool?)
  case level(db: Double)
  case volatile(text: String)
  case final(text: String)
  case stopped(cancelled: Bool)
  case assets(locale: String, state: AssetState, progress: Double?)
  case micRestarted
  case speechStart
  case utterance(text: String, speechEnd: Double, finalizeMs: Double)
  case playing(id: String)
  case played(id: String)
  case playbackLevel(db: Double)
  case muted(Bool, by: MuteSource)
  case voices([VoiceInfo])
  /// `locale` names the language of the `prepare`, `assets` or `installAssets` the error answers, when there is one.
  case error(ErrorCode, text: String, locale: String? = nil)
}

/// The protocol's bounds. Lengths are counted as JavaScript counts them (UTF-16 units), since that is what Atelier's
/// schema checks.
enum Bounds {
  static let locale = 35
  static let words = 100
  static let word = 100
  static let text = 8000
  static let errorText = 500
  static let device = 200
  static let id = 100
  static let voice = 200
  /// A `play`'s PCM as base64, at most.
  static let pcm = 64 * 1024
  static let eouMin = 50
  static let eouMax = 5000
  /// The longest wait after a hanging word, and how many such words a start may name, each at most `trailingWord` long.
  static let eouHang = 8000
  static let trailing = 200
  static let trailingWord = 24
  static let rates = [16000, 22050, 24000, 44100]
  /// Longer lines are refused before they are parsed: room for a `play`'s 64 KB of base64 and its fields.
  static let line = 65_536 + 1_024
  /// An event line stays under the 64 KB Atelier reads: a `voices` list is cut to fit.
  static let eventLine = 48_000

  static func length(_ s: String) -> Int { s.utf16.count }

  /// The longest start of `s` within `limit` units, never cutting a character in two.
  static func prefix(_ s: String, _ limit: Int) -> String {
    if length(s) <= limit { return s }
    var used = 0
    var end = s.startIndex
    for i in s.indices {
      let n = String(s[i]).utf16.count
      if used + n > limit { break }
      used += n
      end = s.index(after: i)
    }
    return String(s[..<end])
  }

  /// The longest end of `s` within `limit` units, never cutting a character in two.
  static func suffix(_ s: String, _ limit: Int) -> String {
    String(prefix(String(s.reversed()), limit).reversed())
  }

  /// `s` in pieces of at most `limit` units, cut after a space where there is one, else between characters. A single
  /// character longer than the limit is emitted whole in a piece of its own (never cut: the parser reads whole characters).
  static func pieces(_ s: String, _ limit: Int) -> [String] {
    var rest = Substring(s)
    var out: [String] = []
    while length(String(rest)) > limit {
      let head = prefix(String(rest), limit)
      // One character longer than the limit still goes out, whole: every piece takes at least one, so this ends.
      if head.isEmpty, let first = rest.first {
        out.append(String(first))
        rest = rest.dropFirst()
        continue
      }
      var cut = head.endIndex
      if let space = head.lastIndex(where: { $0.isWhitespace }), space > head.startIndex { cut = head.index(after: space) }
      let piece = String(head[..<cut])
      out.append(piece)
      rest = rest.dropFirst(piece.count)
    }
    if !rest.isEmpty { out.append(String(rest)) }
    return out
  }
}

struct BadCommand: Error {
  let text: String
}

/// Any key of a JSON object, so a command can be checked for fields it doesn't have.
private struct Key: CodingKey {
  let stringValue: String
  init(_ s: String) { stringValue = s }
  init?(stringValue: String) { self.stringValue = stringValue }
  var intValue: Int? { nil }
  init?(intValue: Int) { nil }
}

extension Command: Decodable {
  init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: Key.self)
    let t = try c.decode(String.self, forKey: Key("t"))
    func only(_ fields: String...) throws {
      let extra = c.allKeys.map(\.stringValue).filter { $0 != "t" && !fields.contains($0) }.sorted()
      if !extra.isEmpty { throw BadCommand(text: "\(t): unexpected \(extra.joined(separator: ", "))") }
    }
    func locale() throws -> String {
      let s = try c.decode(String.self, forKey: Key("locale"))
      guard (1...Bounds.locale).contains(Bounds.length(s)) else { throw BadCommand(text: "\(t): locale out of bounds") }
      return s
    }
    func words() throws -> [String] {
      let w = try c.decode([String].self, forKey: Key("words"))
      guard w.count <= Bounds.words, w.allSatisfy({ Bounds.length($0) <= Bounds.word }) else {
        throw BadCommand(text: "\(t): words out of bounds")
      }
      return w
    }
    func id() throws -> String {
      let s = try c.decode(String.self, forKey: Key("id"))
      guard (1...Bounds.id).contains(Bounds.length(s)) else { throw BadCommand(text: "\(t): id out of bounds") }
      return s
    }
    switch t {
    case "prepare":
      try only("locale", "words")
      self = .prepare(locale: try locale(), words: try words())
    case "start":
      try only("mode", "voiceProcessing", "eou")
      var start = Start()
      if let mode = try c.decodeIfPresent(String.self, forKey: Key("mode")) {
        guard let m = Start.Mode(rawValue: mode) else { throw BadCommand(text: "start: unknown mode") }
        start.mode = m
      }
      let processing = try c.decodeIfPresent(Bool.self, forKey: Key("voiceProcessing"))
      var eou: Start.EndOfUtterance?
      if c.contains(Key("eou")) {
        let e = try c.nestedContainer(keyedBy: Key.self, forKey: Key("eou"))
        let extra = e.allKeys.map(\.stringValue).filter { !["min", "max", "hang", "trailing"].contains($0) }
        guard extra.isEmpty else { throw BadCommand(text: "start: eou: unexpected \(extra.sorted().joined(separator: ", "))") }
        let lo = try e.decode(Int.self, forKey: Key("min"))
        let hi = try e.decode(Int.self, forKey: Key("max"))
        let hang = try e.decodeIfPresent(Int.self, forKey: Key("hang"))
        let trailing = try e.decodeIfPresent([String].self, forKey: Key("trailing")) ?? []
        guard (Bounds.eouMin...Bounds.eouMax).contains(lo), (Bounds.eouMin...Bounds.eouMax).contains(hi), lo <= hi,
          hang.map({ (hi...Bounds.eouHang).contains($0) }) ?? true else {
          throw BadCommand(text: "start: eou out of bounds")
        }
        guard trailing.count <= Bounds.trailing, trailing.allSatisfy(Start.EndOfUtterance.isWord) else {
          throw BadCommand(text: "start: eou: trailing words out of bounds")
        }
        eou = Start.EndOfUtterance(min: lo, max: hi, hang: hang, trailing: Set(trailing))
      }
      if start.mode == .voice {
        guard let processing, let eou else { throw BadCommand(text: "start: a voice start needs voiceProcessing and eou") }
        start.voiceProcessing = processing
        start.eou = eou
      }
      self = .start(start)
    case "context":
      try only("words")
      self = .context(words: try words())
    case "stop":
      try only()
      self = .stop
    case "cancel":
      try only()
      self = .cancel
    case "assets":
      try only("locale")
      self = .assets(locale: try locale())
    case "installAssets":
      try only("locale")
      self = .installAssets(locale: try locale())
    case "mute":
      try only("send")
      // Present only as true, as Atelier's schema has it.
      let send = try c.decodeIfPresent(Bool.self, forKey: Key("send"))
      if send == false { throw BadCommand(text: "mute: send is only ever true") }
      self = .mute(send: send == true)
    case "unmute":
      try only()
      self = .unmute
    case "play":
      try only("id", "pcm", "rate", "cue")
      let encoded = try c.decode(String.self, forKey: Key("pcm"))
      let rate = try c.decode(Int.self, forKey: Key("rate"))
      guard (1...Bounds.pcm).contains(Bounds.length(encoded)), let pcm = Data(base64Encoded: encoded), Bounds.rates.contains(rate) else {
        throw BadCommand(text: "play: pcm or rate out of bounds")
      }
      let cue = try c.decodeIfPresent(Bool.self, forKey: Key("cue"))
      if cue == false { throw BadCommand(text: "play: cue is only ever true") }
      self = .play(id: try id(), pcm: pcm, rate: rate, cue: cue == true)
    case "playEnd":
      try only("id")
      self = .playEnd(id: try id())
    case "stopPlayback":
      try only()
      self = .stopPlayback
    case "say":
      try only("id", "text", "voice")
      let text = try c.decode(String.self, forKey: Key("text"))
      let voice = try c.decode(String.self, forKey: Key("voice"))
      guard (1...Bounds.text).contains(Bounds.length(text)), Bounds.length(voice) <= Bounds.voice else {
        throw BadCommand(text: "say: text or voice out of bounds")
      }
      self = .say(id: try id(), text: text, voice: voice)
    case "voices":
      try only()
      self = .voices
    case "quit":
      try only()
      self = .quit
    default:
      throw BadCommand(text: "unknown command \(Bounds.prefix(t, 40))")
    }
  }

  /// One stdin line as a command; anything else is a `BadCommand` saying why.
  static func parse(_ line: String) throws(BadCommand) -> Command {
    guard Bounds.length(line) <= Bounds.line else { throw BadCommand(text: "line too long") }
    do {
      return try JSONDecoder().decode(Command.self, from: Data(line.utf8))
    } catch let e as BadCommand {
      throw e
    } catch {
      throw BadCommand(text: "not a command")
    }
  }
}

extension Event: Encodable {
  private enum K: String, CodingKey {
    case t, locale, device, rate, voiceProcessing, db, text, cancelled, state, progress, code
    case speechEnd, finalizeMs, id, muted, by, list, name, lang
  }

  func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: K.self)
    switch self {
    case let .ready(locale):
      try c.encode("ready", forKey: .t)
      try c.encode(Bounds.prefix(locale, Bounds.locale), forKey: .locale)
    case .listening:
      try c.encode("listening", forKey: .t)
    case let .mic(device, rate, voiceProcessing):
      try c.encode("mic", forKey: .t)
      try c.encode(Bounds.prefix(device, Bounds.device), forKey: .device)
      try c.encode(rate.isFinite && rate > 0 ? rate : 1, forKey: .rate)
      if let voiceProcessing { try c.encode(voiceProcessing, forKey: .voiceProcessing) }
    case let .level(db):
      try c.encode("level", forKey: .t)
      try c.encode(db.isFinite ? (min(0, max(-160, db)) * 10).rounded() / 10 : -160, forKey: .db)
    case let .volatile(text):
      try c.encode("volatile", forKey: .t)
      try c.encode(Bounds.suffix(text, Bounds.text), forKey: .text)
    case let .final(text):
      try c.encode("final", forKey: .t)
      try c.encode(Bounds.prefix(text, Bounds.text), forKey: .text)
    case let .stopped(cancelled):
      try c.encode("stopped", forKey: .t)
      try c.encode(cancelled, forKey: .cancelled)
    case let .assets(locale, state, progress):
      try c.encode("assets", forKey: .t)
      try c.encode(Bounds.prefix(locale, Bounds.locale), forKey: .locale)
      try c.encode(state.rawValue, forKey: .state)
      if let progress, progress.isFinite { try c.encode(min(1, max(0, progress)), forKey: .progress) }
    case .micRestarted:
      try c.encode("micRestarted", forKey: .t)
    case .speechStart:
      try c.encode("speechStart", forKey: .t)
    case let .utterance(text, speechEnd, finalizeMs):
      try c.encode("utterance", forKey: .t)
      try c.encode(Bounds.prefix(text, Bounds.text), forKey: .text)
      try c.encode(speechEnd.isFinite ? max(0, (speechEnd * 10).rounded() / 10) : 0, forKey: .speechEnd)
      try c.encode(finalizeMs.isFinite ? max(0, finalizeMs.rounded()) : 0, forKey: .finalizeMs)
    case let .playing(id):
      try c.encode("playing", forKey: .t)
      try c.encode(Bounds.prefix(id, Bounds.id), forKey: .id)
    case let .played(id):
      try c.encode("played", forKey: .t)
      try c.encode(Bounds.prefix(id, Bounds.id), forKey: .id)
    case let .playbackLevel(db):
      try c.encode("playbackLevel", forKey: .t)
      try c.encode(db.isFinite ? (min(0, max(-160, db)) * 10).rounded() / 10 : -160, forKey: .db)
    case let .muted(muted, by):
      try c.encode("muted", forKey: .t)
      try c.encode(muted, forKey: .muted)
      try c.encode(by.rawValue, forKey: .by)
    case let .voices(list):
      try c.encode("voices", forKey: .t)
      var items = c.nestedUnkeyedContainer(forKey: .list)
      for v in list {
        var item = items.nestedContainer(keyedBy: K.self)
        try item.encode(Bounds.prefix(v.id, Bounds.voice), forKey: .id)
        try item.encode(Bounds.prefix(v.name, Bounds.voice), forKey: .name)
        try item.encode(Bounds.prefix(v.lang, Bounds.locale), forKey: .lang)
      }
    case let .error(code, text, locale):
      try c.encode("error", forKey: .t)
      try c.encode(code.rawValue, forKey: .code)
      if let locale { try c.encode(Bounds.prefix(locale, Bounds.locale), forKey: .locale) }
      try c.encode(Bounds.prefix(text, Bounds.errorText), forKey: .text)
    }
  }
}

/// stdout. Events come from the main actor, the audio threads and the model download, so each line is written whole
/// under a lock, unbuffered: Atelier reads it at once.
final class Output: Sendable {
  static let shared = Output()
  private let lock = NSLock()

  func send(_ event: Event) {
    guard let data = try? JSONEncoder().encode(event) else { return }
    write(data)
  }

  /// A final text of any length, as as many `final` events as the bounds need.
  func sendFinal(_ text: String) {
    for piece in Bounds.pieces(text, Bounds.text) { send(.final(text: piece)) }
  }

  /// The voices as one `voices` event: the first of them that fit an event line (a few hundred voices are about 40 KB).
  func sendVoices(_ all: [VoiceInfo]) {
    var list = all.filter { !$0.id.isEmpty && Bounds.length($0.id) <= Bounds.voice }
    while let data = try? JSONEncoder().encode(Event.voices(list)), data.count > Bounds.eventLine, !list.isEmpty {
      list.removeLast(max(1, list.count / 10))
    }
    send(.voices(list))
  }

  func line(_ s: String) {
    write(Data(s.utf8))
  }

  private func write(_ data: Data) {
    var line = data
    line.append(0x0A)
    lock.lock()
    defer { lock.unlock() }
    try? FileHandle.standardOutput.write(contentsOf: line)
  }
}
