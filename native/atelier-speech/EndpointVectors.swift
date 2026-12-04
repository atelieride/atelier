// The shared end-of-utterance vectors (tests/fixtures/voice-endpoint-vectors.json) as the self-test reads them: the
// timelines Endpoint runs, the texts its word checks take, and the ops UtteranceBook runs. What each case should give
// stays in the file for the test that compares; the iPhone app reads its copy of the file the same way.
import Foundation

struct EndpointVectors: Decodable {
  struct Eou: Decodable {
    let min: Int
    let max: Int
    let hang: Int?
    let trailing: [String]
  }

  /// A stretch of loud windows, from ≤ t < until (ms).
  struct Span: Decodable {
    let from: Int
    let until: Int
  }

  /// The words heard from `from` (ms) on, until the next entry.
  struct Words: Decodable {
    let from: Int
    let text: String
  }

  /// `hold`, `reset` or `release` at `at` (ms).
  struct Event: Decodable {
    let at: Int
    let action: String
    enum CodingKeys: String, CodingKey { case at, action = "do" }
  }

  struct EndpointCase: Decodable {
    let name: String
    let eou: Eou?
    let db: Double?
    let until: Int?
    let loud: [Span]
    let words: [Words]
    let events: [Event]?
    enum CodingKeys: String, CodingKey { case name = "case", eou, db, until, loud, words, events }
  }

  /// Endpoint's cases and the defaults they share.
  struct Timelines: Decodable {
    let eou: Eou
    let db: Double
    let windowEvery: Int
    let askEvery: Int
    let until: Int
    let cases: [EndpointCase]
  }

  struct Text: Decodable {
    let text: String
  }

  struct TrailsOff: Decodable {
    let trailing: [String]
    let cases: [Text]
  }

  struct Texts: Decodable {
    let cases: [Text]
  }

  /// `volatile` and `final` (text, start, end), `close` (boundary), `settling`, `heard`, `through`.
  struct BookOp: Decodable {
    let op: String
    let text: String?
    let start: Double?
    let end: Double?
    let boundary: Double?
  }

  struct BookCase: Decodable {
    let name: String
    let ops: [BookOp]
    enum CodingKeys: String, CodingKey { case name = "case", ops }
  }

  struct Book: Decodable {
    let cases: [BookCase]
  }

  let endpoint: Timelines
  let trailsOff: [TrailsOff]
  let endsSentence: Texts
  let book: Book
}
