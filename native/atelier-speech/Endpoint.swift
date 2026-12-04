// Where an utterance starts and ends in voice mode. Speech energy (the feed's 1/15 s windows) starts one and sends
// `speechStart`; the silence after the last loud window ends it, after `min` ms when the words so far end a sentence or
// a question, after `hang` ms when they stop on a word that leaves a sentence hanging ("vorrei che", "and the": the
// person is thinking of how to go on) and after `max` ms otherwise; words that stopped changing 1.5 s ago end it too
// (longer by as much as `hang` is longer than `max` after a hanging word), as steady noise louder than speech (a road, a
// café) never goes silent; and no utterance runs past 30 s. Windows arrive on an audio thread and the
// verdict is asked from the main actor, so the state is behind a lock. While an utterance is being closed (its words
// settling, which can take a while on a busy Mac) the next one's `speechStart` waits, and goes out once the closed one's
// `utterance` has: Atelier always hears the two in the order they were said.
import Foundation

final class Endpoint: @unchecked Sendable {
  /// A window louder than this (dB RMS) is speech: well above a quiet room and the echo canceller's residue, well below
  /// a voice at arm's length.
  static let speechDb = -45.0
  /// An utterance that has run this long (ms) is ended whatever the silence.
  static let longest = 30_000.0
  /// Words heard that have not changed for this long (ms) end the utterance, silence or not.
  static let stillWords = 1500.0

  private let lock = NSLock()
  private let out: Output
  let min: Double
  let max: Double
  /// The silence that ends an utterance whose words stop on one of `trailing`.
  let hang: Double
  let trailing: Set<String>
  /// The longest an utterance runs (ms): `Endpoint.longest`, but in the self-tests.
  let longest: Double
  private var speaking = false
  private var began = 0.0
  private var lastSpeech = 0.0
  /// The words heard so far in this utterance, and when they last changed.
  private var words = ""
  private var wordsAt = 0.0
  /// An utterance is being closed: a new one's `speechStart` waits for `release`.
  private var holding = false
  private var heldStart = false

  init(out: Output, min: Int, max: Int, hang: Int? = nil, trailing: Set<String> = [], longest: Double = Endpoint.longest) {
    self.out = out
    self.min = Double(min)
    self.max = Double(max)
    self.hang = Double(Swift.max(hang ?? max, max))
    self.trailing = trailing
    self.longest = longest
  }

  /// The monotonic clock the events' times are on, in ms.
  static func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000 }

  /// One window's energy, from the audio thread; `t` is when it ended (now, except in the self-test).
  func window(db: Double, at t: Double = Endpoint.now()) {
    guard db > Self.speechDb else { return }
    lock.withLock {
      if !speaking {
        speaking = true
        began = t
        if holding { heldStart = true } else { out.send(.speechStart) }
      }
      lastSpeech = t
    }
  }

  var isSpeaking: Bool { lock.withLock { speaking } }

  /// The time the last loud window ended, once there was speech.
  var speechEnd: Double { lock.withLock { lastSpeech } }

  /// The moment the speech ended, if the utterance is over at `now`: silent for `hang` ms (the text stops on a word that
  /// leaves it hanging), `min` ms (it ends a sentence) or `max` ms (neither), or 30 s long; or, with no silence, `words`
  /// (what has been heard of it so far) the same for 1.5 s, longer after a hanging word, which ended when they last
  /// changed.
  func due(at now: Double, endsSentence: Bool, trailsOff: Bool = false, words: String = "") -> Double? {
    lock.withLock {
      guard speaking else { return nil }
      if words != self.words {
        self.words = words
        wordsAt = now
      }
      let silence = trailsOff ? hang : endsSentence ? min : max
      if now - lastSpeech >= silence || now - began >= longest { return lastSpeech }
      if !words.isEmpty, now - wordsAt >= Self.stillWords + (trailsOff ? hang - max : 0) { return wordsAt }
      return nil
    }
  }

  func reset() {
    lock.withLock {
      speaking = false
      words = ""
      heldStart = false
    }
  }

  /// The utterance before is being closed: a `speechStart` for the next one waits.
  func hold() {
    lock.withLock { holding = true }
  }

  /// The utterance before is out: a `speechStart` that waited goes now, before any window can send another.
  func release() {
    lock.withLock {
      holding = false
      if heldStart, speaking { out.send(.speechStart) }
      heldStart = false
    }
  }

  /// Whether `text` stops on one of `trailing`: its last word, whatever punctuation the recognizer put after it (a full
  /// stop or a comma can mark the pause itself). Where a sentence starts the word may be capitalised ("Ma"); further on
  /// a capital is a name or a label ("la Serie A"). A question or an exclamation ends whatever its last word.
  func trailsOff(_ text: String) -> Bool {
    guard !trailing.isEmpty else { return false }
    let s = text.replacingOccurrences(of: "\u{2019}", with: "'")
    func inWord(_ c: Character) -> Bool { c.isLetter || c.isNumber || c == "'" }
    guard let last = s.lastIndex(where: inWord) else { return false }
    if s[s.index(after: last)...].contains(where: { $0 == "?" || $0 == "!" }) { return false }
    let head = s[...last]
    let first = head.lastIndex(where: { !inWord($0) }).map { head.index(after: $0) } ?? head.startIndex
    let word = String(head[first...])
    let starts = head[..<first].last(where: { inWord($0) || ".!?…".contains($0) }).map { !inWord($0) } ?? true
    return trailing.contains(starts ? word.lowercased() : word)
  }

  /// Whether `text` ends a sentence or a question.
  static func endsSentence(_ text: String) -> Bool {
    guard let last = text.trimmingCharacters(in: .whitespacesAndNewlines).last else { return false }
    return ".!?…".contains(last)
  }
}
