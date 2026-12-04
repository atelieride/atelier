// --selftest: a dictation of an audio file instead of the microphone. The file is played into the same Feed the mic's
// tap uses, at real-time pace and in ~100 ms buffers like a live capture, so prepare, start, the results and stop's
// finalize all run as they do live; it prints the same event lines. The microphone is never opened.
import AVFoundation
import Foundation
import Speech

@MainActor
enum SelfTest {
  static let usage = "usage: atelier-speech --selftest <audio file> --locale <id> [--words w1,w2] [--runs n] [--cancel-first] [--announce-delay ms] [--finalize-hang ms] [--load-hang ms] [--first-load-hang ms]"

  /// Runs prepare, then `runs` times start + stop on the file (the first one ended by cancel with --cancel-first).
  /// --announce-delay holds the main actor that long between the file's start and `mic`/`listening`, as a slow
  /// device lookup would, while the file already plays. --finalize-hang holds every finalize of the first analyzer
  /// asked to finalize back that long, as Apple's that never returns (or returns late) under load; one loaded in its
  /// place finalizes as Apple's does. --load-hang holds every load after the first one back that long, as a model that
  /// never comes; --first-load-hang holds the prepare's own load, as a cold model on a Mac under load. The audio the capture keeps is logged before and after each stop. The exit status: 0 when every step
  /// went through.
  static func run(_ args: [String]) async -> Int32 {
    var file: String?
    var locale: String?
    var words: [String] = []
    var runs = 1
    var cancelFirst = false
    var announceDelay = 0
    var finalizeHang: Int?
    var loadHang: Int?
    var firstLoadHang: Int?
    var i = 0
    while i < args.count {
      let value = i + 1 < args.count ? args[i + 1] : nil
      switch args[i] {
      case "--selftest": file = value
      case "--locale": locale = value
      case "--words": words = (value ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
      case "--runs": runs = Int(value ?? "") ?? 0
      case "--announce-delay": announceDelay = Int(value ?? "") ?? -1
      case "--finalize-hang": finalizeHang = Int(value ?? "") ?? -1
      case "--load-hang": loadHang = Int(value ?? "") ?? -1
      case "--first-load-hang": firstLoadHang = Int(value ?? "") ?? -1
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
    guard let file, let locale, (1...5).contains(runs), (0...2000).contains(announceDelay), (0...600_000).contains(finalizeHang ?? 0),
      (0...600_000).contains(loadHang ?? 0), (0...600_000).contains(firstLoadHang ?? 0) else {
      FileHandle.standardError.write(Data("\(usage)\n".utf8))
      return 64
    }
    let url = URL(fileURLWithPath: file)
    let recognizer = Recognizer(out: .shared)
    if let finalizeHang { recognizer.finalizeHangForTest = .milliseconds(finalizeHang) }
    if let loadHang { recognizer.loadHangForTest = .milliseconds(loadHang) }
    if let firstLoadHang { recognizer.firstLoadHangForTest = .milliseconds(firstLoadHang) }
    guard await recognizer.prepare(locale, words: Array(words.prefix(Bounds.words)).map { Bounds.prefix($0, Bounds.word) }) else { return 1 }
    for run in 0..<runs {
      let source = FileSource(url)
      let hold = { if announceDelay > 0 { Thread.sleep(forTimeInterval: Double(announceDelay) / 1000) } }
      guard await recognizer.start(needsMic: false, beforeAnnounce: hold, { source }) else { return 1 }
      await source.played()
      Diagnostics.log("audio kept while the dictation ran: \(recognizer.keptSecondsForTest) s")
      if run == 0, cancelFirst { await recognizer.cancel() } else { await recognizer.stop() }
      Diagnostics.log("audio kept after the dictation: \(recognizer.keptSecondsForTest) s")
    }
    await recognizer.shutdown()
    return 0
  }
}

extension SelfTest {
  static let voiceUsage = """
    usage: atelier-speech --selftest-voice <audio file> --locale <id> [--words w1,w2] [--stop-after <ms>]
             [--mute-after <ms> [--send | --stem] [--unmute-after <ms>]] [--hold-from <ms> --hold-until <ms>]
             [--play-from <ms> --play-until <ms>]... [--finalize-delay <ms>] [--finalize-hang <ms>] [--load-hang <ms>]
             [--echo-late <ms> [--echo-reversed]] [--echo-deferred] [--echo-on-open]
             [--echo-off-after <ms>] [--longest <ms>] [--mic-lost-after <ms>] [--assets-after <ms>]... [--assets-hang <ms>]
             [--hang <ms> --trailing w1,w2]
           atelier-speech --selftest-voice --play <ms> [--rate <hz>] [--fail-build]
           atelier-speech --selftest-voice --say <text> [--then <text>] [--rebuild-after <ms>]
           atelier-speech --selftest-voice --book | --cue | --convert | --config-change | --config-stop | --endpoint | --gate |
                  --reopen | --ready | --system-mute | --voice-processing
    """

  /// What a voice self-test does to a capture on a file while it runs, at times from its start.
  private struct Steps {
    var stopAfter: Int?
    var muteAfter: Int?
    var unmuteAfter: Int?
    var send = false
    var stem = false
    /// Hold-to-talk after a mute: the microphone opens at `holdFrom` and closes at `holdUntil`, sending the sentence in
    /// progress, as Atelier asks while Space is held.
    var holdFrom: Int?
    var holdUntil: Int?
    /// Replies that play from each of these times until the matching one of `playUntil`, one after the other.
    var playFrom: [Int] = []
    var playUntil: [Int] = []
    /// How long each utterance's finalize takes on top of the recognizer's own, as on a Mac under load.
    var finalizeDelay: Int?
    /// How long every finalize of the first analyzer asked to finalize is held back before the recognizer's own runs,
    /// as Apple's finalize that never returns (or returns late) under load; one loaded in its place finalizes as
    /// Apple's does.
    var finalizeHang: Int?
    /// How long every analyzer load after the first is held back before it starts, as a model load stalled by a Mac under
    /// load.
    var loadHang: Int?
    /// The longest an utterance runs, in ms, in place of the 30 s a capture allows.
    var longest: Int?
    /// The system echoes the mutes the app sets this many ms after the last one, as macOS may; newest first with
    /// `echoReversed`.
    var echoLate: Int?
    var echoReversed = false
    /// The system reports a state the app set while the microphone was closed only once it opens again, as macOS does.
    var echoDeferred = false
    /// The system also reports its own state each time the microphone opens, as macOS does with AirPods: the state the
    /// app last set, as it stood the moment the microphone opened.
    var echoOnOpen = false
    /// The capture starts with the echo canceller on and loses it at this time, as when a device that refuses it is
    /// plugged in and the engine is built again.
    var echoOffAfter: Int?
    /// The microphone stops at this time, as when its device goes away.
    var micLostAfter: Int?
    /// Atelier asks what the recognizer has for the capture's language at each of these times; the system takes
    /// `assetsHang` ms longer to answer the first question, as a query that stalls.
    var assetsAfter: [Int] = []
    var assetsHang: Int?
    /// The start's wait after a hanging word, and those words, as Atelier sends them.
    var hang: Int?
    var trailing: [String] = []
  }

  /// Voice mode with no audio hardware. With a file: prepare, a voice-mode start on the file (end of utterance 500/800
  /// ms, `--hang` ms after the `--trailing` words if asked, no voice processing), the silence after it that ends the
  /// last utterance, then stop; the steps asked for happen on the way (a stop, a mute by the app or by the system's
  /// gesture and its unmute, hold-to-talk while muted, a voice that plays for a while, a slow finalize or one that hangs,
  /// a system that echoes the app's mutes, late or once the microphone opens again, an echo canceller lost on the way, a
  /// microphone that stops, questions about the model that the system is slow to answer). Without a file, playback and
  /// the pieces of voice mode on their own, rendered offline to nowhere. Exit status 0 when every step went through.
  static func runVoice(_ args: [String]) async -> Int32 {
    var file: String?
    var locale: String?
    var words: [String] = []
    var playMs: Int?
    var say: String?
    var then: String?
    var rebuildAfter: Int?
    var failBuild = false
    var only: String?
    var steps = Steps()
    var rate = 24000
    var i = 1
    if args.count > 1, !args[1].hasPrefix("--") {
      file = args[1]
      i = 2
    }
    let flags: Set<String> = ["--book", "--cue", "--convert", "--config-change", "--config-stop", "--endpoint", "--gate", "--reopen", "--ready",
                              "--system-mute", "--voice-processing"]
    while i < args.count {
      let value = i + 1 < args.count ? args[i + 1] : nil
      let ms = Int(value ?? "")
      switch args[i] {
      case "--locale": locale = value
      case "--words": words = (value ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
      case "--play": playMs = ms
      case "--say": say = value
      case "--then": then = value
      case "--rebuild-after": rebuildAfter = ms
      case "--rate": rate = ms ?? 0
      case "--stop-after": steps.stopAfter = ms
      case "--mute-after": steps.muteAfter = ms
      case "--unmute-after": steps.unmuteAfter = ms
      case "--hold-from": steps.holdFrom = ms
      case "--hold-until": steps.holdUntil = ms
      case "--play-from": if let ms { steps.playFrom.append(ms) }
      case "--play-until": if let ms { steps.playUntil.append(ms) }
      case "--finalize-delay": steps.finalizeDelay = ms
      case "--finalize-hang": steps.finalizeHang = ms ?? -1
      case "--load-hang": steps.loadHang = ms ?? -1
      case "--longest": steps.longest = ms ?? -1
      case "--echo-late": steps.echoLate = ms
      case "--echo-off-after": steps.echoOffAfter = ms
      case "--mic-lost-after": steps.micLostAfter = ms
      case "--assets-after": if let ms { steps.assetsAfter.append(ms) }
      case "--assets-hang": steps.assetsHang = ms ?? -1
      case "--hang": steps.hang = ms ?? -1
      case "--trailing": steps.trailing = (value ?? "").split(separator: ",").map(String.init)
      case "--send", "--stem", "--fail-build", "--echo-reversed", "--echo-deferred", "--echo-on-open":
        switch args[i] {
        case "--send": steps.send = true
        case "--stem": steps.stem = true
        case "--echo-reversed": steps.echoReversed = true
        case "--echo-deferred": steps.echoDeferred = true
        case "--echo-on-open": steps.echoOnOpen = true
        default: failBuild = true
        }
        i += 1
        continue
      case let flag where flags.contains(flag):
        only = flag
        i += 1
        continue
      default:
        FileHandle.standardError.write(Data("\(voiceUsage)\n".utf8))
        return 64
      }
      i += 2
    }
    if file == nil {
      switch only {
      case "--book": return await bookCases()
      case "--cue": return await cueCase()
      case "--convert": return convertCases()
      case "--config-change": return await configChangeCases()
      case "--config-stop": return await configStopCases()
      case "--endpoint": return endpointCases()
      case "--gate": return gateCase()
      case "--reopen": return await reopenCase()
      case "--system-mute": return await systemMuteCase()
      case "--voice-processing": return voiceProcessingCases()
      case "--ready": return readyCases()
      default: break
      }
    }
    if let playMs, file == nil, (1...10_000).contains(playMs), Bounds.rates.contains(rate) {
      return await playSilence(ms: playMs, rate: rate, failBuild: failBuild)
    }
    if let say, file == nil, playMs == nil {
      return await saySentences(say, then: then, rebuildAfter: rebuildAfter)
    }
    guard let file, let locale, playMs == nil, only == nil, (0...600_000).contains(steps.finalizeHang ?? 0), (0...600_000).contains(steps.loadHang ?? 0),
      (0...600_000).contains(steps.assetsHang ?? 0), (1...30_000).contains(steps.longest ?? 30_000),
      (800...Bounds.eouHang).contains(steps.hang ?? 800), steps.trailing.allSatisfy(Start.EndOfUtterance.isWord) else {
      FileHandle.standardError.write(Data("\(voiceUsage)\n".utf8))
      return 64
    }
    let systemMute = TestSystemMute(echoMs: steps.echoLate, reversed: steps.echoReversed, deferred: steps.echoDeferred, onOpen: steps.echoOnOpen)
    let host = AudioHost(manual: true)
    let recognizer = Recognizer(out: .shared, host: host, systemMute: systemMute)
    if let ms = steps.finalizeDelay { recognizer.finalizeDelayForTest = .milliseconds(ms) }
    if let ms = steps.finalizeHang { recognizer.finalizeHangForTest = .milliseconds(ms) }
    if let ms = steps.loadHang { recognizer.loadHangForTest = .milliseconds(ms) }
    if let ms = steps.longest { recognizer.longestForTest = Double(ms) }
    if let ms = steps.assetsHang { recognizer.assetsHangForTest = .milliseconds(ms) }
    guard await recognizer.prepare(locale, words: Array(words.prefix(Bounds.words)).map { Bounds.prefix($0, Bounds.word) }) else { return 1 }
    // Silence after the file, as a live microphone keeps feeding when nobody speaks: until the stop the run asks for, if
    // any, so the capture never runs out of audio before it.
    let source = FileSource(URL(fileURLWithPath: file), trailingSilence: steps.stopAfter.map { max(2, $0 / 1000 + 1) } ?? 2, live: true)
    source.voiceProcessingForTest = steps.echoOffAfter != nil
    source.inputChangedForTest = { systemMute.input(open: $0) }
    var request = Start()
    request.mode = .voice
    request.eou.hang = steps.hang
    request.eou.trailing = Set(steps.trailing)
    guard await recognizer.start(needsMic: false, voice: request, { source }) else { return 1 }
    let began = ContinuousClock.now
    var timeline: [(at: Int, step: @MainActor () async -> Void)] = []
    if let at = steps.muteAfter {
      timeline.append((at, { [steps] in
        if steps.stem { systemMute.press(true) } else { await recognizer.handle(.mute(send: steps.send)) }
      }))
    }
    if let at = steps.unmuteAfter {
      timeline.append((at, { [steps] in
        if steps.stem { systemMute.press(false) } else { await recognizer.handle(.unmute) }
      }))
    }
    if let at = steps.holdFrom { timeline.append((at, { await recognizer.handle(.unmute) })) }
    if let at = steps.holdUntil { timeline.append((at, { await recognizer.handle(.mute(send: true)) })) }
    // Replies that go on playing (no playEnd) until the voice is stopped.
    for (n, at) in steps.playFrom.enumerated() {
      timeline.append((at, { await recognizer.handle(.play(id: "voice-\(n)", pcm: Data(count: 4800), rate: 24000, cue: false)) }))
    }
    for at in steps.playUntil { timeline.append((at, { await recognizer.handle(.stopPlayback) })) }
    // What the engine reports once it was built again without the echo canceller, for a device just plugged in.
    if let at = steps.echoOffAfter {
      timeline.append((at, {
        source.voiceProcessingForTest = false
        source.currentForTest = (device: "Test speakerphone", rate: 16000)
        recognizer.voiceProcessingChanged()
      }))
    }
    for at in steps.assetsAfter { timeline.append((at, { await recognizer.handle(.assets(locale: locale)) })) }
    if let at = steps.micLostAfter { timeline.append((at, { host.lost?("the microphone stopped: its device went away") })) }
    if let at = steps.stopAfter { timeline.append((at, { await recognizer.stop() })) }
    for (at, step) in timeline.sorted(by: { $0.at < $1.at }) {
      let due = began + .milliseconds(at)
      if ContinuousClock.now < due { try? await Task.sleep(until: due, clock: .continuous) }
      await step()
    }
    if steps.stopAfter == nil {
      await source.played()
      // The silence after the file has run: the end of its last utterance is the timer's to find, once a new analyzer
      // on its way has heard it (a busy Mac loads one slowly; a fixed wait lost the last sentence then).
      let deadline = ContinuousClock.now + .seconds(20)
      try? await Task.sleep(for: .milliseconds(300))
      while !recognizer.settledForTest, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(50)) }
      await recognizer.stop()
    }
    Diagnostics.log("audio kept after the capture: \(recognizer.keptSecondsForTest) s")
    await recognizer.shutdown()
    return 0
  }

  /// `ms` of silence as PCM, in chunks of 100 ms, through Playback on a manual-rendering host.
  private static func playSilence(ms: Int, rate: Int, failBuild: Bool) async -> Int32 {
    let host = AudioHost(manual: true)
    host.failBuild = failBuild
    let playback = Playback(host: host, out: .shared)
    let chunk = Data(count: rate / 10 * 2)
    for _ in 0..<max(1, ms / 100) { playback.handle(.play(id: "selftest", pcm: chunk, rate: rate, cue: false)) }
    playback.handle(.playEnd(id: "selftest"))
    let idle = await idle(playback, within: .seconds(10))
    host.shutdown()
    return idle ? 0 : 1
  }

  private static func idle(_ playback: Playback, within limit: Duration) async -> Bool {
    let deadline = ContinuousClock.now + limit
    while !playback.isIdle, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
    return playback.isIdle
  }

  /// One JSON line of a self-test made of cases.
  private static func emit(_ fields: [String: Any]) {
    let data = (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])) ?? Data()
    Output.shared.line(String(decoding: data, as: UTF8.self))
  }

  /// A reply that keeps playing (a second of silence, its end not come yet) and a cue sent while it plays: the cue is
  /// heard to its end at once, and stopping the voice afterwards ends the reply alone.
  private static func cueCase() async -> Int32 {
    let host = AudioHost(manual: true)
    let playback = Playback(host: host, out: .shared)
    playback.handle(.play(id: "voice", pcm: Data(count: 48000), rate: 24000, cue: false))
    playback.handle(.play(id: "cue", pcm: Data(count: 4800), rate: 24000, cue: true))
    playback.handle(.playEnd(id: "cue"))
    try? await Task.sleep(for: .milliseconds(500))
    playback.handle(.stopPlayback)
    let idle = await idle(playback, within: .seconds(3))
    host.shutdown()
    return idle ? 0 : 1
  }

  /// 100 ms of a tone at 24 kHz, mono, then stereo, then mono again, each converted as a chunk would be: one line per case
  /// with the frames and the peak that came out.
  private static func convertCases() -> Int32 {
    let playback = Playback(host: AudioHost(manual: true), out: .shared)
    for (name, channels) in [("mono", 1), ("stereo", 2), ("mono-again", 1)] {
      guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24000, channels: AVAudioChannelCount(channels), interleaved: false),
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 2400), let data = buffer.floatChannelData
      else { return 1 }
      buffer.frameLength = 2400
      for c in 0..<channels {
        for i in 0..<2400 { data[c][i] = 0.5 * sin(2 * .pi * 440 * Float(i) / 24000) }
      }
      let result = playback.convertForTest(buffer)
      var peak: Float = 0
      if let result, let out = result.floatChannelData {
        for i in 0..<Int(result.frameLength) { peak = max(peak, abs(out[0][i])) }
      }
      emit(["case": name, "frames": result.map { Int($0.frameLength) } ?? -1, "peak": Double(peak)])
    }
    return 0
  }

  /// Configuration changes on an engine that plays: one posted for an engine already replaced (it must change nothing),
  /// one for the engine running (it restarts that engine), one when a change rebuilds the engine (as with voice
  /// processing on), and one more right after that rebuild (it restarts the new engine rather than rebuilding it again):
  /// one line per case with the restarts seen and whether the engine is still the one from before.
  private static func configChangeCases() async -> Int32 {
    let host = AudioHost(manual: true)
    let playback = Playback(host: host, out: .shared)
    playback.keepOutput = true
    let restarts = Count()
    host.restarted = { restarts.n += 1 }
    playback.handle(.play(id: "x", pcm: Data(count: 4800), rate: 24000, cue: false))
    playback.handle(.playEnd(id: "x"))
    guard await idle(playback, within: .seconds(3)) else { return 1 }
    for name in ["stale", "stale-build", "current", "rebuild", "rebuild-again"] {
      restarts.n = 0
      host.rebuildOnChangeForTest = name.hasPrefix("rebuild")
      guard let before = host.engineForTest else { return 1 }
      if name == "stale-build" {
        // A change that reaches the handler although the engine it was posted for has been replaced since (the system's
        // queue and a rebuild racing): the handler alone must see it is about an older engine.
        let old = host.buildForTest
        do { try host.rebuildForTest() } catch { return 1 }
        let replaced = host.engineForTest
        host.configurationChangedForTest(build: old)
        try? await Task.sleep(for: .milliseconds(300))
        let now = host.engineForTest
        emit(["case": name, "restarts": restarts.n, "sameEngine": now != nil && now === replaced])
        continue
      }
      postConfigurationChange(for: before)
      if name == "stale" {
        // The change waits on the main queue while the engine it is about is replaced, as when a mute rebuilds the
        // engine at the moment the device changes.
        let deadline = Date().addingTimeInterval(1)
        while OperationQueue.main.operationCount == 0, Date() < deadline {}
        do { try host.rebuildForTest() } catch { return 1 }
      }
      let replaced = host.engineForTest
      try? await Task.sleep(for: .milliseconds(300))
      let now = host.engineForTest
      emit(["case": name, "restarts": restarts.n, "sameEngine": now != nil && now === (name == "stale" ? replaced : before)])
    }
    host.shutdown()
    return 0
  }

  /// A reply of 20 s of a tone, chunk by chunk as a speech service streams it, on an engine rendering offline, stopped under
  /// it as the system stops an engine when the device changes rate or a headset switches profile; then restarted, as an
  /// engine without voice processing is, or built again, as one with it is. One line per case with the seconds of sound
  /// rendered before the stop and in all: what had not been heard at the stop plays after it, so the whole reply is
  /// heard.
  private static func configStopCases() async -> Int32 {
    var tone = Data(count: 4800)
    tone.withUnsafeMutableBytes { raw in
      for i in 0..<2400 { raw.storeBytes(of: Int16(16000 * sin(2 * .pi * 440 * Double(i) / 24000)).littleEndian, toByteOffset: i * 2, as: Int16.self) }
    }
    for name in ["restart", "rebuild"] {
      let host = AudioHost(manual: true)
      host.rebuildOnChangeForTest = name == "rebuild"
      let playback = Playback(host: host, out: .shared)
      playback.keepOutput = true
      for _ in 0..<200 { playback.handle(.play(id: name, pcm: tone, rate: 24000, cue: false)) }
      playback.handle(.playEnd(id: name))
      try? await Task.sleep(for: .milliseconds(100))
      let before = host.renderedSoundForTest
      host.systemStopForTest()
      guard await idle(playback, within: .seconds(20)) else { return 1 }
      emit(["case": name, "beforeStop": before, "rendered": host.renderedSoundForTest])
      host.shutdown()
    }
    return 0
  }

  /// Voice processing's way to an engine that starts, with no engine built: the tries `AudioHost.attempts` makes when
  /// builds fail as scripted, the speaker's format matched to the microphone's, the line a failure logs (with made-up
  /// devices), and the system's default devices as they are described (their properties only, nothing opened). One line
  /// per case.
  private static func voiceProcessingCases() -> Int32 {
    let vp = AudioHost.Built(input: true, voiceProcessing: true, output: true)
    let start = NSError(domain: "com.apple.coreaudio.avfaudio", code: -10875)
    func failure(differ: Bool) -> VoiceProcessingFailure {
      VoiceProcessingFailure(step: "starting the engine", error: start, report: "devices", formatsDiffer: differ)
    }
    // Which builds fail, by what they are: "vp", "vp-matched", "plain".
    let scripts: [(String, AudioHost.Built, Bool, [String: VoiceProcessingFailure])] = [
      ("formats-differ", vp, false, ["vp": failure(differ: true)]),
      ("formats-differ-matched-fails", vp, false, ["vp": failure(differ: true), "vp-matched": failure(differ: false)]),
      ("formats-alike", vp, false, ["vp": failure(differ: false)]),
      ("matched-already", vp, true, ["vp-matched": failure(differ: true)]),
      ("plain-fails", AudioHost.Built(input: true, voiceProcessing: false, output: true), false, ["plain": failure(differ: false)])
    ]
    for (name, target, matched, fails) in scripts {
      var tries: [String] = []
      var logged: [String] = []
      var built = "error"
      do {
        let made = try AudioHost.attempts(target, matched: matched, build: { t, m in
          let kind = t.voiceProcessing ? (m ? "vp-matched" : "vp") : "plain"
          tries.append(kind)
          if let failure = fails[kind] { throw failure }
        }, log: { logged.append($0) })
        built = made.built.voiceProcessing ? (made.matched ? "vp-matched" : "vp") : "plain"
      } catch {}
      emit(["case": name, "tries": tries, "built": built, "logged": logged])
    }
    // The same memory asked again and again, as one helper's voice mode starts: which builds each devices' engine fails.
    let memory = VoiceProcessingMemory()
    let byDevices: [String: [String: VoiceProcessingFailure]] = [
      "airpods": ["vp": failure(differ: true), "vp-matched": failure(differ: false)],
      "headset": ["vp": failure(differ: true)],
      "built-in": [:],
      "": ["vp": failure(differ: false)]
    ]
    let sequence: [(String?, Bool)] = [
      ("airpods", true), ("airpods", true), ("built-in", true), ("built-in", true), ("headset", true), ("headset", true),
      (nil, true), (nil, true), ("airpods", false)
    ]
    var runs: [[String: Any]] = []
    var skipLine: Any = NSNull()
    for (devices, wantsVoiceProcessing) in sequence {
      var tries: [String] = []
      var built = "error"
      let fails = byDevices[devices ?? ""] ?? [:]
      do {
        let made = try memory.attempts(AudioHost.Built(input: true, voiceProcessing: wantsVoiceProcessing, output: true), matched: false, devices: devices,
          build: { t, m in
            let kind = t.voiceProcessing ? (m ? "vp-matched" : "vp") : "plain"
            tries.append(kind)
            if let failure = fails[kind] { throw failure }
          }, log: { line in if line.contains("before") { skipLine = line } })
        built = made.built.voiceProcessing ? (made.matched ? "vp-matched" : "vp") : "plain"
      } catch {}
      var run: [String: Any] = ["devices": devices ?? NSNull(), "tries": tries, "built": built]
      if !wantsVoiceProcessing { run["plainAsked"] = true }
      runs.append(run)
    }
    emit(["case": "memory", "runs": runs, "skipLine": skipLine])
    let format = { (rate: Double, channels: AVAudioChannelCount) in AVAudioFormat(standardFormatWithSampleRate: rate, channels: channels)! }
    let headset = VoiceProcessingFailure.matched(mic: format(24000, 1), speaker: format(48000, 2))
    let alike = VoiceProcessingFailure.matched(mic: format(48000, 1), speaker: format(48000, 1))
    emit(["case": "matched", "headset": headset.map(VoiceProcessingFailure.text) ?? NSNull(), "alike": alike.map(VoiceProcessingFailure.text) ?? NSNull()])
    let report = VoiceProcessingFailure.report(
      input: AudioDevice(name: "Test headset", transport: "bluetooth", rate: 24000, channels: 1),
      output: AudioDevice(name: "Test headset", transport: "bluetooth", rate: 48000, channels: 2),
      micHardware: format(24000, 1), micClient: format(24000, 1), speakerClient: format(48000, 2), speakerHardware: format(48000, 2))
    emit(["case": "report", "line": VoiceProcessingFailure(step: "starting the engine", error: start, report: report, formatsDiffer: true).description])
    emit(["case": "devices", "input": AudioDevice.systemDefault(input: true)?.text ?? NSNull(), "output": AudioDevice.systemDefault(input: false)?.text ?? NSNull(),
          "named": AudioDevice.defaultsKey() != nil])
    return 0
  }

  /// When a voice capture's microphone is announced, on buffers of 100 ms by their loudest sample: the index of the buffer
  /// at which `ReadyGate` says so (nil: never, within the buffers given). One line per case.
  private static func readyCases() -> Int32 {
    let sound: Float = 0.01
    let sequences: [(String, [Float])] = [
      ("sound-first", Array(repeating: sound, count: 10)),
      ("silent-start", Array(repeating: 0, count: 4) + Array(repeating: sound, count: 10)),
      ("silent-only", Array(repeating: 0, count: 30)),
      ("sound-then-quiet", [0, 0, sound] + Array(repeating: 0, count: 10)),
      ("dither", Array(repeating: 1e-7, count: 3) + Array(repeating: sound, count: 10))
    ]
    for (name, peaks) in sequences {
      var gate = ReadyGate()
      let ready = peaks.firstIndex { gate.take(peak: $0, seconds: 0.1) }
      emit(["case": name, "ready": ready ?? NSNull()])
    }
    return 0
  }

  /// Posts the engine's configuration change from another thread, as the system does. The observer runs on the main
  /// queue, so it runs once the main actor lets it.
  private nonisolated static func postConfigurationChange(for engine: AVAudioEngine) {
    let box = EngineBox(engine)
    DispatchQueue.global().async {
      NotificationCenter.default.post(name: .AVAudioEngineConfigurationChange, object: box.engine)
    }
  }

  /// The handler the system calls when the person mutes with its gesture, called from a thread of the system's: the
  /// change reaches the main actor. One line with the state delivered and where it ran.
  private static func systemMuteCase() async -> Int32 {
    let seen = Seen()
    let handler = AppSystemMute.handler { muted in seen.record(muted, onMain: Thread.isMainThread) }
    DispatchQueue.global().async { _ = handler(true) }
    let deadline = ContinuousClock.now + .seconds(2)
    while seen.value == nil, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
    guard let (muted, onMain) = seen.value else { return 1 }
    emit(["case": "system-mute", "muted": muted, "onMain": onMain])
    return 0
  }

  /// Half duplex on a feed and its endpoint, with no audio hardware: a 440 Hz tone at 48 kHz (a voice) fills two level
  /// windows and a little of a third, with a gate call that changes nothing on the way (an echo canceller back while
  /// nothing plays); then a reply closes the gate and drops the words as its start does (the endpoint reset), and once
  /// the gate reopens only silence comes. Lines in order: the tone's level and speechStart events, then
  /// `{"case":"gate","step":"reopened"}` when the gate reopens, then those the silence gives, then one line with whether
  /// the endpoint finds an utterance's end after it and the peak sample of the audio the analyzer gets after the gate.
  private static func gateCase() -> Int32 {
    // A level window is 1/15 s: 3200 frames at 48 kHz. 4800 + 2200 frames of tone: two windows, and 600 frames of a third.
    guard let format = analyzerFormat(), let loud = micBuffer(4800, loud: true), let more = micBuffer(2200, loud: true),
      let silence = micBuffer(4800, loud: false)
    else { return 1 }
    let (_, before) = AsyncStream<AnalyzerInput>.makeStream()
    let feed = Feed(format: format, input: before, out: .shared, keep: .seconds(1)) { _ in }
    let endpoint = Endpoint(out: .shared, min: 500, max: 800)
    feed.onEnergy { endpoint.window(db: $0) }
    feed.open(keeping: true)
    feed.announce {}
    feed.push(loud)
    feed.gate(false)
    feed.push(more)
    feed.gate(true)
    endpoint.reset()
    feed.push(loud)
    feed.gate(false)
    // A timeline that starts at the gate's end: what the feed keeps from here on is the audio given to the analyzer after
    // the gate, nothing before it.
    let (_, after) = AsyncStream<AnalyzerInput>.makeStream()
    feed.retarget(after, from: feed.fedTime)
    emit(["case": "gate", "step": "reopened"])
    for _ in 0..<10 { feed.push(silence) }
    let due = endpoint.due(at: Endpoint.now() + 5000, endsSentence: false)
    emit(["case": "gate", "step": "after", "due": due.map { $0 as Any } ?? NSNull(), "peak": feed.keptPeakForTest])
    feed.close()
    return 0
  }

  /// A capture closed in the middle of a word and opened again on the same feed, with no audio hardware: a voice
  /// capture's mute and unmute, then a dictation's stop and the next dictation. Each: 4800 frames of a 440 Hz tone at
  /// 48 kHz, the close, the open, then silence. One line each with the peak sample of the audio the analyzer gets after
  /// the open.
  private static func reopenCase() async -> Int32 {
    guard let format = analyzerFormat(), let loud = micBuffer(4800, loud: true), let silence = micBuffer(4800, loud: false) else { return 1 }
    for (name, keeping) in [("reopen-voice", true), ("reopen-dictation", false)] {
      let (_, before) = AsyncStream<AnalyzerInput>.makeStream()
      let feed = Feed(format: format, input: before, out: .shared, keep: .seconds(1)) { _ in }
      feed.open(keeping: keeping)
      feed.push(loud)
      feed.close()
      feed.open(keeping: keeping)
      // What the analyzer gets from the open on (the close let go of any audio kept, so nothing is given again).
      let (after, input) = AsyncStream<AnalyzerInput>.makeStream()
      feed.retarget(input, from: feed.fedTime)
      for _ in 0..<10 { feed.push(silence) }
      feed.close()
      input.finish()
      var peak = 0
      for await piece in after {
        // The buffer an input hands back lives only as long as the reference to it.
        let buffer = piece.buffer
        guard let data = buffer.int16ChannelData else { continue }
        for i in 0..<Int(buffer.frameLength) { peak = max(peak, abs(Int(data[0][i]))) }
      }
      emit(["case": name, "peak": peak])
    }
    return 0
  }

  /// The audio format of an analyzer in the self-tests that feed one directly: 16-bit samples, as it takes them.
  private static func analyzerFormat() -> AVAudioFormat? {
    AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false)
  }

  /// `frames` of a microphone's audio at 48 kHz, mono: a 440 Hz tone (a voice), or silence.
  private static func micBuffer(_ frames: Int, loud: Bool) -> AVAudioPCMBuffer? {
    guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48000, channels: 1, interleaved: false),
      let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)), let data = b.floatChannelData
    else { return nil }
    b.frameLength = AVAudioFrameCount(frames)
    for i in 0..<frames { data[0][i] = loud ? 0.5 * sin(2 * .pi * 440 * Float(i) / 48000) : 0 }
    return b
  }

  /// Where utterances end, on synthetic times (ms), with no audio: steady noise above the speech threshold with words
  /// that stop changing, words that keep changing, no words at all, and silence after a sentence, after words that stop
  /// on a hanging word ("che", "quando", with or without the punctuation the recognizer may add) and after words that
  /// don't. End of utterance 500/800 ms, 2.5 s after a hanging word. One line per case with the time the end was found
  /// and the speech end it gave (null when none within 6 s).
  private static func endpointCases() -> Int32 {
    func run(_ name: String, loudUntil: Int, words: (Int) -> String) {
      let endpoint = Endpoint(out: .shared, min: 500, max: 800, hang: 2500, trailing: ["che", "quando", "ma", "a", "and", "the"])
      var found: [String: Any] = ["case": name, "due": NSNull(), "speechEnd": NSNull()]
      for t in 0...6000 {
        if t % 66 == 0, t < loudUntil { endpoint.window(db: -30, at: Double(t)) }
        let heard = words(t)
        if t % 40 == 0, let end = endpoint.due(at: Double(t), endsSentence: Endpoint.endsSentence(heard), trailsOff: endpoint.trailsOff(heard),
                                               words: heard) {
          found["due"] = t
          found["speechEnd"] = end
          break
        }
      }
      emit(found)
    }
    run("noise-steady-words", loudUntil: 6001) { $0 < 300 ? "" : "hello there" }
    run("noise-changing-words", loudUntil: 6001) { "word \($0 / 400)" }
    run("noise-no-words", loudUntil: 6001) { _ in "" }
    run("silence-after-sentence", loudUntil: 1000) { $0 < 300 ? "" : "hello there." }
    // The words heard settle while the speech goes on, as a recognizer's do.
    for (name, text) in [("silence-after-hanging-word", "vorrei che"), ("silence-after-hanging-word-dot", "vorrei che."),
                         ("silence-after-hanging-word-comma", "vorrei che,"), ("silence-after-hanging-word-capital", "Ma"),
                         ("silence-after-hanging-word-new-sentence", "Ho finito. Ma"), ("silence-after-capital-label", "guardo la Serie A"),
                         ("silence-after-hanging-question", "da quando?"), ("silence-after-plain-words", "vorrei questo"),
                         ("silence-after-word-ending-like-one", "vorrei qualche")] {
      run(name, loudUntil: 1000) { $0 < 700 ? "" : text }
    }
    run("noise-steady-hanging-word", loudUntil: 6001) { $0 < 300 ? "" : "vorrei che" }
    return 0
  }

  /// UtteranceBook on synthetic results, no audio at all: one JSON line per case with the utterances' texts in order.
  private static func bookCases() async -> Int32 {
    func emit(_ name: String, _ texts: [String]) { Self.emit(["case": name, "utterances": texts]) }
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

    // The recognizer settles a sentence on its own at a pause, its final's range starting where the words do while its
    // volatile words' started at the end of the sentence before (the silence between them included): it settles them,
    // and the words count once.
    book = UtteranceBook()
    book.final("First sentence.", start: 0, end: 1.74)
    _ = book.close(boundary: 1.2)
    book.volatile(" Second one.", start: 1.74, end: 3.9)
    book.final(" Second one.", start: 2.16, end: 3.9)
    emit("trimmed-final", [book.close(boundary: 2.9)])

    // The recognizer settles the words of an utterance in two finals, the first one over part of the volatile words only:
    // they are still settling until the second one comes, and the utterance has both.
    book = UtteranceBook()
    book.volatile(" Second one. Third", start: 1.74, end: 6)
    book.final(" Second one.", start: 2.16, end: 3.9)
    let split = book.settling
    book.final(" Third", start: 4.2, end: 6)
    Self.emit(["case": "split-final", "utterances": [book.close(boundary: 5.5)], "settling": [split, book.settling]])

    // A final over all the volatile words, ending where they do before the silence they ran into: nothing more to settle.
    book = UtteranceBook()
    book.volatile("Second one.", start: 0, end: 2.5058)
    book.final("Second one.", start: 0.72, end: 2.04)
    let whole = book.settling
    Self.emit(["case": "whole-final", "utterances": [book.close(boundary: 1.2)], "settling": [whole]])

    // Volatile words with no text (the recognizer taking back what it showed) leave nothing to settle.
    book = UtteranceBook()
    book.final("First sentence.", start: 0, end: 1.1)
    book.volatile("", start: 1.1, end: 1.4)
    let empty = book.settling
    Self.emit(["case": "empty-volatile", "utterances": [book.close(boundary: 1.2)], "settling": [empty]])

    // The end of an utterance waits for its words to settle: the second of two finals, come while it waits, is in it.
    let held = HeldBook()
    held.book.volatile(" Second one. Third", start: 1.74, end: 6)
    held.book.final(" Second one.", start: 2.16, end: 3.9)
    let late = Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(100))
      held.book.final(" Third", start: 4.2, end: 6)
    }
    await Recognizer.waitForWords { held.book }
    let settled = held.book.close(boundary: 5.5)
    await late.value
    emit("split-final-late", [settled])

    // Volatile words that start before the boundary and run past it are taken whole: the words taken end where they do.
    book = UtteranceBook()
    book.final("First sentence.", start: 0, end: 1.1)
    book.volatile(" Second", start: 1.1, end: 3.2)
    let taken = book.close(boundary: 1.2)
    Self.emit(["case": "through", "utterances": [taken], "through": book.closedThrough])
    return 0
  }

  /// `text` in the system voice rendered to a null output, the engine rebuilt `rebuildAfter` ms in when asked; with
  /// `then`, a second sentence said right after it, as a reply's clauses are. Reports on stderr the seconds of audio it
  /// rendered and the order its chunks went on the node, as runs of the same id ("a×12 b×9").
  private static func saySentences(_ text: String, then: String?, rebuildAfter: Int?) async -> Int32 {
    let host = AudioHost(manual: true)
    let playback = Playback(host: host, out: .shared)
    let order = Order()
    playback.onSchedule = { order.ids.append($0) }
    if let then {
      playback.handle(.say(id: "a", text: text, voice: ""))
      playback.handle(.say(id: "b", text: then, voice: ""))
    } else {
      playback.handle(.say(id: "selftest", text: text, voice: ""))
    }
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
    var runs: [(String, Int)] = []
    for id in order.ids {
      if let last = runs.last, last.0 == id { runs[runs.count - 1].1 += 1 } else { runs.append((id, 1)) }
    }
    Diagnostics.log("rendered \(playback.scheduledSeconds) s")
    Diagnostics.log("scheduled: \(runs.map { "\($0.0)×\($0.1)" }.joined(separator: " "))")
    host.shutdown()
    return playback.isIdle ? 0 : 1
  }
}

/// A book that results reach while the end of an utterance waits on it.
@MainActor
private final class HeldBook {
  var book = UtteranceBook()
}

/// The system's input mute in a self-test: what the app sets is logged on stderr, and `press` plays the system's
/// gesture. With `echoMs`, each state the app sets comes back as a change, as the system may report the app's own mute:
/// all of them `echoMs` after the last one set, in the order they were set or, with `reversed`, newest first (two
/// reports a moment apart may reach the app either way round). With `deferred`, as macOS does, a state set while the
/// microphone is closed is reported only once it opens again, a moment after, however long it stayed closed; one set
/// while it is open comes back `echoMs` later (at once without it). With `onOpen`, each time the microphone opens the
/// system also reports its own state as it stood then: the last state set, which the app is about to change.
@MainActor
final class TestSystemMute: SystemMute {
  private var changed: (@MainActor @Sendable (Bool) -> Void)?
  private let echoMs: Int?
  private let reversed: Bool
  private let deferred: Bool
  private var echoes: [Bool] = []
  private var echoing: Task<Void, Never>?
  private let onOpen: Bool
  private var inputOpen = true
  /// The states set while the microphone was closed, reported once it opens.
  private var held: [Bool] = []
  /// The last state set.
  private var state: Bool?

  init(echoMs: Int? = nil, reversed: Bool = false, deferred: Bool = false, onOpen: Bool = false) {
    self.echoMs = echoMs
    self.reversed = reversed
    self.deferred = deferred
    self.onOpen = onOpen
  }

  func watch(_ changed: @escaping @MainActor @Sendable (Bool) -> Void) { self.changed = changed }
  func unwatch() { changed = nil }

  /// The microphone closed (a mute) or opened again (an unmute).
  func input(open: Bool) {
    inputOpen = open
    if onOpen, open, let now = state {
      Task { @MainActor in
        try? await Task.sleep(for: .milliseconds(20))
        self.changed?(now)
      }
    }
    guard deferred, open, !held.isEmpty else { return }
    let due = held
    held = []
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(100))
      for muted in due { self.changed?(muted) }
    }
  }

  func set(_ muted: Bool) {
    Diagnostics.log("system input mute set to \(muted)")
    state = muted
    if deferred, !inputOpen {
      held.append(muted)
      return
    }
    guard let echoMs = echoMs ?? (deferred ? 0 : nil) else { return }
    echoes.append(muted)
    echoing?.cancel()
    echoing = Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(echoMs))
      guard !Task.isCancelled else { return }
      let due = self.reversed ? self.echoes.reversed() : self.echoes
      self.echoes = []
      for muted in due { self.changed?(muted) }
    }
  }
  func press(_ muted: Bool) { changed?(muted) }
}

/// What the system's mute handler delivered, and on which thread: set once, from wherever it runs.
private final class Seen: @unchecked Sendable {
  private let lock = NSLock()
  private var got: (Bool, Bool)?
  var value: (Bool, Bool)? { lock.withLock { got } }
  func record(_ muted: Bool, onMain: Bool) { lock.withLock { if got == nil { got = (muted, onMain) } } }
}

@MainActor
private final class Count {
  var n = 0
}

@MainActor
private final class Order {
  var ids: [String] = []
}

private final class EngineBox: @unchecked Sendable {
  let engine: AVAudioEngine
  init(_ engine: AVAudioEngine) { self.engine = engine }
}

/// An audio file in place of the microphone, played on a thread of its own at real-time pace.
@MainActor
final class FileSource: AudioSource {
  /// Self-tests only: the capture counts as going through the echo canceller, as a microphone's does.
  var voiceProcessingForTest = false
  var voiceProcessing: Bool { voiceProcessingForTest }
  /// Self-tests only: the device that took the file's place, as a microphone plugged in mid-capture.
  var currentForTest: (device: String, rate: Double)?
  var current: (device: String, rate: Double)? { currentForTest }
  /// Self-tests only: told when a mute closes the microphone (false) and an unmute opens it again (true). The file plays
  /// on meanwhile: the feed, closed by the mute, takes none of it.
  var inputChangedForTest: (@MainActor (Bool) -> Void)?
  func suspend() throws { inputChangedForTest?(false) }
  func resume() throws { inputChangedForTest?(true) }
  private let url: URL
  private let player = FilePlayer()
  private var done: AsyncStream<Void>?
  private let trailingSilence: Int
  private let live: Bool

  /// `trailingSilence`: seconds of digital silence fed after the file ends before `played()` returns. `live`: silence
  /// goes on after that until the source is stopped (a minute at most), as a live microphone keeps feeding when nobody
  /// speaks: voice mode places the end of an utterance on the audio fed, which must keep pace with the clock.
  init(_ url: URL, trailingSilence: Int = 0, live: Bool = false) {
    self.url = url
    self.trailingSilence = trailingSilence
    self.live = live
  }

  func start(into feed: Feed) throws -> (device: String, rate: Double) {
    let file = try AVAudioFile(forReading: url)
    let rate = file.processingFormat.sampleRate
    let (stream, finished) = AsyncStream<Void>.makeStream()
    done = stream
    let player = self.player
    let reader = Reader(file)
    let silence = trailingSilence
    let live = live
    Thread.detachNewThread {
      player.play(reader, into: feed, trailingSilence: silence, live: live) { finished.finish() }
      finished.finish()
    }
    return (url.lastPathComponent, rate)
  }

  func stop() {
    player.stop()
  }

  /// Returns once the whole file and its trailing silence have gone into the feed (or the source was stopped).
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

  /// The longest the silence after the file and its trailing silence goes on, in tenths of a second.
  private static let longestSilence = 600

  func play(_ reader: Reader, into feed: Feed, trailingSilence: Int, live: Bool, played: () -> Void) {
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
    for n in 0..<(trailingSilence * 10 + (live ? Self.longestSilence : 0)) where !stopped.isSet {
      if n == trailingSilence * 10 { played() }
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
