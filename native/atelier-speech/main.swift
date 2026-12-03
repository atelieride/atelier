// atelier-speech: Apple's on-device speech recognizer (SpeechAnalyzer, macOS 26) as a helper Atelier starts for live
// dictation. It speaks JSON lines (Wire.swift): commands on stdin, events on stdout.
//
//   atelier-speech --version                    {"protocol":1}
//   atelier-speech                              serves the protocol until `quit` or the end of stdin
//   atelier-speech --selftest <file> --locale <id> [--words w1,w2] [--runs n] [--cancel-first]
//                                               dictations of a file instead of the mic (SelfTest.swift)
//   atelier-speech --selftest-voice <file> --locale <id> [--words w1,w2] [steps]
//                                               voice mode on a file: its utterances, with a stop, a mute or a voice
//                                               playing on the way; no microphone, no voice processing
//   atelier-speech --selftest-voice --play <ms> [--rate <hz>] | --say <text> [--then <text>] | --cue | --convert |
//                  --config-change | --endpoint | --book
//                                               playback and voice mode's pieces, rendered to a null output
import Foundation

@main
struct AtelierSpeech {
  static func main() async {
    let args = Array(CommandLine.arguments.dropFirst())
    if args == ["--version"] {
      Output.shared.line("{\"protocol\":\(protocolVersion)}")
      exit(0)
    }
    if args.first == "--selftest" {
      exit(await SelfTest.run(args))
    }
    if args.first == "--selftest-voice" {
      exit(await SelfTest.runVoice(args))
    }
    guard args.isEmpty else {
      FileHandle.standardError.write(Data("usage: atelier-speech [--version]\n\(SelfTest.usage)\n\(SelfTest.voiceUsage)\n".utf8))
      exit(64)
    }
    await serve()
    exit(0)
  }

  /// Commands are handled one at a time, in order; a model install and a question about a model run on their own, so
  /// `quit` and the rest still come through meanwhile.
  @MainActor
  static func serve() async {
    let out = Output.shared
    let recognizer = Recognizer(out: out, systemMute: AppSystemMute())
    for await line in stdinLines() {
      if line.allSatisfy(\.isWhitespace) { continue }
      let command: Command
      do {
        command = try Command.parse(line)
      } catch {
        out.send(.error(.internal, text: "bad command: \(error.text)"))
        continue
      }
      if command == .quit { break }
      await recognizer.handle(command)
    }
    await recognizer.shutdown()
  }

  /// stdin's lines, read on a thread of their own: a blocking read on the main actor would starve the transcriber's
  /// results, and no text would arrive until stdin closed.
  static func stdinLines() -> AsyncStream<String> {
    let (lines, sink) = AsyncStream<String>.makeStream()
    Thread.detachNewThread {
      while let line = readLine(strippingNewline: true) { sink.yield(line) }
      sink.finish()
    }
    return lines
  }
}
