// Where an utterance starts and ends in voice mode. Speech energy (the feed's 1/15 s windows) starts one and sends
// `speechStart`; the silence after the last loud window ends it, after `min` ms when the words so far end a sentence or
// a question and after `max` ms otherwise; and no utterance runs past 30 s. Windows arrive on an audio thread and the
// verdict is asked from the main actor, so the state is behind a lock.
import Foundation

final class Endpoint: @unchecked Sendable {
  /// A window louder than this (dB RMS) is speech: well above a quiet room and the echo canceller's residue, well below
  /// a voice at arm's length.
  static let speechDb = -45.0
  /// An utterance that has run this long (ms) is ended whatever the silence.
  static let longest = 30_000.0

  private let lock = NSLock()
  private let out: Output
  let min: Double
  let max: Double
  private var speaking = false
  private var began = 0.0
  private var lastSpeech = 0.0

  init(out: Output, min: Int, max: Int) {
    self.out = out
    self.min = Double(min)
    self.max = Double(max)
  }

  /// The monotonic clock the events' times are on, in ms.
  static func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000 }

  /// One window's energy, from the audio thread.
  func window(db: Double) {
    guard db > Self.speechDb else { return }
    let t = Self.now()
    lock.withLock {
      if !speaking {
        speaking = true
        began = t
        out.send(.speechStart)
      }
      lastSpeech = t
    }
  }

  var isSpeaking: Bool { lock.withLock { speaking } }

  /// The time the last loud window ended, once there was speech.
  var speechEnd: Double { lock.withLock { lastSpeech } }

  /// The moment the silence began, if the utterance is over at `now`: silent for `min` ms (the text ends a sentence) or
  /// `max` ms (it doesn't), or 30 s long.
  func due(at now: Double, endsSentence: Bool) -> Double? {
    lock.withLock {
      guard speaking else { return nil }
      if now - lastSpeech >= (endsSentence ? min : max) || now - began >= Self.longest { return lastSpeech }
      return nil
    }
  }

  func reset() {
    lock.withLock { speaking = false }
  }

  /// Whether `text` ends a sentence or a question.
  static func endsSentence(_ text: String) -> Bool {
    guard let last = text.trimmingCharacters(in: .whitespacesAndNewlines).last else { return false }
    return ".!?…".contains(last)
  }
}
