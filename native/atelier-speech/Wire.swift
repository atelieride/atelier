// The helper's protocol with Atelier: one JSON object per line, commands on stdin, events on stdout. It mirrors
// src/shared/speech/protocol.ts field for field, with the same bounds: a command outside them is refused, and an event
// is cut to them before it goes out, so Atelier never drops a line it could have read.
import Foundation

/// What `--version` prints, the version of this protocol: the packaged-app check compares it with Atelier's own.
let protocolVersion = 1

/// A message from Atelier.
enum Command: Equatable {
  case prepare(locale: String, words: [String])
  case start
  case context(words: [String])
  case stop
  case cancel
  case assets(locale: String)
  case installAssets(locale: String)
  case quit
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

/// A message to Atelier.
enum Event {
  case ready(locale: String)
  case listening
  case mic(device: String, rate: Double)
  case level(db: Double)
  case volatile(text: String)
  case final(text: String)
  case stopped(cancelled: Bool)
  case assets(locale: String, state: AssetState, progress: Double?)
  case micRestarted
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
  /// Longer lines are refused before they are parsed.
  static let line = 65_536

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
    switch t {
    case "prepare":
      try only("locale", "words")
      self = .prepare(locale: try locale(), words: try words())
    case "start":
      try only("mode")
      guard try c.decode(String.self, forKey: Key("mode")) == "dictation" else { throw BadCommand(text: "start: unknown mode") }
      self = .start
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
    case t, locale, device, rate, db, text, cancelled, state, progress, code
  }

  func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: K.self)
    switch self {
    case let .ready(locale):
      try c.encode("ready", forKey: .t)
      try c.encode(Bounds.prefix(locale, Bounds.locale), forKey: .locale)
    case .listening:
      try c.encode("listening", forKey: .t)
    case let .mic(device, rate):
      try c.encode("mic", forKey: .t)
      try c.encode(Bounds.prefix(device, Bounds.device), forKey: .device)
      try c.encode(rate.isFinite && rate > 0 ? rate : 1, forKey: .rate)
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
