// Which words belong to which utterance in voice mode, decided by audio time and not by when a result arrives. A result
// carries the range of audio it covers; that range includes the silence after the words, so a result belongs to an
// utterance by where it starts: before the silence that ended the utterance (its boundary) or after it.
import Foundation

struct UtteranceBook {
  struct Piece: Equatable {
    var text: String
    var start: Double
    var end: Double
  }

  /// Settled words not yet sent in an utterance.
  private(set) var finals: [Piece] = []
  /// The latest volatile words.
  private(set) var pending: Piece?
  /// The boundary of the utterance sent last: results that start before it were carried by it already.
  private var sent = 0.0
  /// The end of volatile words a final settled only in part (fewer words, ending before theirs): the rest of them is
  /// still to come as finals. Nil when nothing is owed.
  private var owed: Double?
  /// Where the words the last `close` took end (audio seconds): volatile words taken whole may run past the boundary, over
  /// words said after the silence began.
  private(set) var closedThrough = 0.0

  /// The latest volatile words (empty when none), for the end-of-sentence check and the settle wait.
  var pendingText: String { pending?.text ?? "" }
  var lastFinalText: String { finals.last?.text ?? "" }
  /// Whether words heard are still to settle: volatile words (with text), or the rest of words a final settled only in
  /// part.
  var settling: Bool { !pendingText.isEmpty || owed != nil }
  /// Everything heard of the utterance in progress: its settled words, then the volatile ones.
  var heardText: String { Self.join(finals.map(\.text) + [pendingText]) }

  mutating func volatile(_ text: String, start: Double, end: Double) {
    pending = Piece(text: text, start: start, end: end)
    // Words still owed are among these now.
    owed = nil
  }

  /// A settled result. Punctuation alone (the recognizer's mark for the silence after the words) settles nothing; one that
  /// starts before the last sent boundary was carried by that utterance and is dropped, leaving the volatile words of the
  /// next one alone; otherwise it settles the volatile words it overlaps, those that start before it ends. The recognizer's
  /// own final for a sentence starts where its words do, while their volatile words started at the end of the sentence
  /// before, the silence between included; the volatile words of a later sentence start where it ends. A final with fewer
  /// words that ends before the volatile words it settles covers only their start: the rest is owed until a result reaches
  /// their end (the recognizer may settle one utterance's words in two finals).
  mutating func final(_ text: String, start: Double, end: Double) {
    if let o = owed, end >= o { owed = nil }
    guard text.contains(where: { $0.isLetter || $0.isNumber }), start >= sent else { return }
    if let p = pending, p.start < end {
      pending = nil
      if end < p.end, Self.count(text) < Self.count(p.text) { owed = p.end }
    }
    finals.append(Piece(text: text, start: start, end: end))
  }

  /// Ends the utterance whose silence began at `boundary` (audio seconds): its words are the finals that start before it,
  /// plus the volatile words that start before it and no final settled. Later finals stay for the next utterance.
  mutating func close(boundary: Double) -> String {
    let mine = finals.filter { $0.start < boundary }
    finals.removeAll { $0.start < boundary }
    var parts = mine.map(\.text)
    var through = mine.map(\.end).max() ?? 0
    if let p = pending, p.start < boundary {
      parts.append(p.text)
      through = Swift.max(through, p.end)
      pending = nil
    }
    sent = boundary
    owed = nil
    closedThrough = through
    return Self.join(parts)
  }

  private static func count(_ text: String) -> Int {
    text.split(whereSeparator: \.isWhitespace).count
  }

  static func join(_ parts: [String]) -> String {
    parts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: " ")
  }
}
