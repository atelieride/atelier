// The recognizer: one SpeechTranscriber in one SpeechAnalyzer, prepared ahead with the mic closed, so a dictation
// starts listening at once. The analyzer and its input stay up across dictations; a dictation only opens and closes
// the audio that flows into it. One whose finalize did not return in time is replaced, as it may still hold words open.
import AVFoundation
import CoreMedia
import Speech

@MainActor
final class Recognizer {
  private let out: Output

  private var locale: Locale?
  private var analyzer: SpeechAnalyzer?
  private var input: AsyncStream<AnalyzerInput>.Continuation?
  private var feed: Feed?
  private var results: Task<Void, Never>?
  /// Counts loads, so results from an analyzer already unloaded are ignored.
  private var generation = 0
  /// The context words the analyzer was given last, so one loaded in its place gets them too.
  private var words: [String] = []
  /// A finalize of this analyzer did not return in time: the last stretch of audio it heard may still be open in it, and
  /// a capture fed right after (the same timeline, no silence between) would get those words back at its start. It serves
  /// no other capture: the next prepare or start loads a new one (in the middle of a voice capture, `renew` already did).
  private var stale = false

  private var source: (any AudioSource)?
  /// The audio engine, shared by capture and playback (voice processing's echo canceller needs the voice that plays to
  /// go through the engine the microphone is in).
  private let host: AudioHost
  private let playback: Playback
  private var capturing = false
  /// What a voice capture adds, while one runs.
  private var voice: Voice?
  /// The words heard but not settled yet (the last volatile result).
  private var pending = ""
  /// Between a dictation's end and the next start, results are dropped: what was cancelled stays cancelled, and what a
  /// stop already sent as final isn't sent twice.
  private var suppressed = false
  /// Results that end at or before this time belong to a dictation already over.
  private var over: CMTime = .zero
  private var installing: Set<String> = []

  /// A voice capture: where utterances end, the words of the one in progress, and whether the microphone is closed by a
  /// mute. `capturing` stays true through a mute: it is a pause of the same capture.
  private final class Voice {
    let endpoint: Endpoint
    var tick: Task<Void, Never>?
    /// Which words belong to which utterance, by audio time.
    var book = UtteranceBook()
    var finalizing = false
    /// A drop asked while an utterance was being closed: the words heard up to then go once it is out.
    var dropThrough: CMTime?
    var muted = false
    /// What `mic` said: the device, its rate, and whether the echo canceller runs.
    var device = ""
    var rate = 0.0
    var voiceProcessing = false
    init(endpoint: Endpoint) { self.endpoint = endpoint }
  }

  /// A new analyzer being loaded, in the middle of a voice capture, to take the place of `old`, whose finalize did not
  /// return. Nothing waits for it but the end of an utterance: a mute, a stop or a cancel is answered meanwhile.
  private final class Renewal {
    let voice: Voice
    let old: SpeechAnalyzer
    /// Where the new analyzer starts hearing: the end of the words sent or dropped last, on the feed's timeline.
    var from: CMTime
    init(voice: Voice, old: SpeechAnalyzer, from: CMTime) {
      self.voice = voice
      self.old = old
      self.from = from
    }

    /// Words dropped or sent up to `end` are not heard again.
    func after(_ end: CMTime) {
      if CMTimeCompare(end, from) > 0 { from = end }
    }
  }

  /// How long a stop waits for the last words to settle once the analyzer has finalized.
  private static let settle: Duration = .milliseconds(400)
  /// How long a finalize may take before the helper goes on without it. Apple's returns within 30 to 140 ms here, six
  /// helpers at work at once included; under load it was seen never to return, which kept a stop, a mute or the end of an
  /// utterance waiting for good: `stopped` or the `utterance` never sent, the next command never read.
  static let finalizeBound: Duration = .seconds(2)
  /// How long a new analyzer's load (the model, its context, its start) may take, at a start or in the middle of a voice
  /// capture, before the helper goes on without it. It takes 20 to 85 ms here, six helpers at work at once included; a
  /// load slow enough to pass this is one Atelier no longer waits for (a dictation gives the helper 10 s to start
  /// listening).
  static let loadBound: Duration = .seconds(10)
  /// How long a prepare's load may take. A prepare never runs during a capture, and Atelier warms a language with one it
  /// doesn't wait on: a cold model on a Mac under load can take longer than a start may, and is still worth having for
  /// the dictations after it. Past this bound it counts as stuck, and is let go.
  static let prepareBound: Duration = .seconds(60)
  /// How much of the audio given lately a voice capture keeps: what came after the end of an utterance, through its
  /// finalize, the words' settling and a new analyzer's load, is heard again by the analyzer that takes the place of a
  /// stuck one.
  private static let replayWindow: Duration = finalizeBound + settle + loadBound + .seconds(1)
  /// Self-tests only: each utterance's finalize takes this much longer, as on a Mac under load.
  var finalizeDelayForTest: Duration?
  /// Self-tests only: every finalize of the first analyzer asked to finalize is held back this long before its own runs,
  /// as Apple's finalize that never returns, or returns late, on an analyzer that is stuck. One loaded in its place
  /// finalizes as Apple's does.
  var finalizeHangForTest: Duration?
  private var hangingForTest: SpeechAnalyzer?
  /// Self-tests only: every analyzer load after the first is held back this long before it starts, as a model load stalled
  /// by a Mac under load.
  var loadHangForTest: Duration?
  /// Self-tests only: the first analyzer load is held back this long before it starts, as a cold model on a Mac under
  /// load.
  var firstLoadHangForTest: Duration?
  private var loadsForTest = 0
  /// Self-tests only: the next question about a language's model is held back this long before the system is asked, as a
  /// system query that stalls.
  var assetsHangForTest: Duration?
  /// Self-tests only: the longest an utterance runs, in ms, in place of `Endpoint.longest`.
  var longestForTest: Double?
  /// Self-tests only: the seconds of audio the feed keeps for a new analyzer to hear again.
  var keptSecondsForTest: Double { feed?.keptSecondsForTest ?? 0 }
  /// Self-tests only: whether a voice capture is done with what it heard: no utterance in progress or being closed, and
  /// no new analyzer on its way.
  var settledForTest: Bool {
    guard let v = voice else { return true }
    return !v.endpoint.isSpeaking && !v.finalizing && renewal == nil
  }
  /// A new analyzer on its way to take the place of a stuck one, in the middle of a voice capture.
  private var renewal: Renewal?
  /// The answer to the last question about a language's model, while it is on its way.
  private var assetsAnswers: Task<Void, Never>?

  /// The system's input mute (the AirPods stem gesture), followed during a voice capture; none in the self-tests.
  private let systemMute: (any SystemMute)?
  /// The system's mute as this capture knows it: the state the app last set on it, or the person's gesture taken since.
  /// A report that says the same changes nothing. nil until the first report or state set.
  private var systemState: Bool?
  /// Until when a report against `systemState` is a late one, not the person's gesture. The system reports the app's
  /// own states back as changes, late, more than once, and in either order; macOS reports a state set while the
  /// microphone is closed (a mute closes it) only once the microphone opens again, and with AirPods it also reports its
  /// own state as the microphone opens, still the mute the app is about to lift. Taken for gestures, those reports would
  /// close the microphone the unmute (or a held Space) just opened. While the microphone stays closed nothing is late:
  /// a report against the app's mute then is the person unmuting with the gesture.
  private var lateUntil: ContinuousClock.Instant?
  /// How long after the app sets a state, with the microphone open, a report against it is a late one.
  private static let echoWindow: Duration = .seconds(1)
  /// How long after the microphone opens again a report against the app's state is a late one: the device may take a
  /// moment to start (a headset switching profile as its microphone opens).
  private static let reopenEchoWindow: Duration = .seconds(2)

  init(out: Output, host: AudioHost = AudioHost(), systemMute: (any SystemMute)? = nil) {
    self.out = out
    self.host = host
    self.systemMute = systemMute
    playback = Playback(host: host, out: out)
    playback.onVoiceBusy = { [weak self] busy in self?.voiceBusy(busy) }
    host.restarted = { [weak self] in self?.micRestarted() }
    host.lost = { [weak self] in self?.micLost($0) }
    host.voiceProcessingChanged = { [weak self] in self?.voiceProcessingChanged() }
  }

  /// The one transcriber setup this helper uses: live text as it is heard (volatile), quickly, plain text.
  nonisolated static func transcriber(for locale: Locale) -> SpeechTranscriber {
    SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
  }

  /// The language Apple recognizes for `requested` (equivalent identifiers included), if any.
  nonisolated static func supportedLocale(_ requested: String) async -> Locale? {
    guard SpeechTranscriber.isAvailable else { return nil }
    return await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: requested))
  }

  /// Whether `locale`'s model is on this Mac. macOS keeps the models for every app: one installed for another app (or
  /// for macOS's own dictation) serves the helper too, although AssetInventory's status, which is about this
  /// process's own reservations, calls it only "supported".
  nonisolated static func installed(_ locale: Locale) async -> Bool {
    let id = locale.identifier(.bcp47)
    return await SpeechTranscriber.installedLocales.contains { $0.identifier(.bcp47) == id }
  }

  func handle(_ command: Command) async {
    switch command {
    case let .prepare(locale, words): await prepare(locale, words: words)
    case let .start(request):
      let host = host
      await start(needsMic: true, voice: request.mode == .voice ? request : nil) {
        MicCapture(host: host, voiceProcessing: request.mode == .voice && request.voiceProcessing)
      }
    case let .context(words): await setContext(words)
    case .stop: await stop()
    case .cancel: await cancel()
    case let .assets(locale): askAssets(locale)
    case let .installAssets(locale): install(locale)
    case let .mute(send): await mute(true, by: .app, send: send)
    case .unmute: await mute(false, by: .app)
    case .play, .playEnd, .stopPlayback, .say, .voices: playback.handle(command)
    case .quit: break
    }
  }

  /// Says what the recognizer has for `locale`, off the command loop: the system can take long to answer (a query that
  /// stalls), and a mute or a stop that comes after the question must not wait for it. The answers still go out in the
  /// order the questions came.
  private func askAssets(_ locale: String) {
    let before = assetsAnswers
    let hang = assetsHangForTest
    assetsHangForTest = nil
    assetsAnswers = Task {
      await before?.value
      if let hang { try? await Task.sleep(for: hang) }
      out.send(.assets(locale: locale, state: await Assets.state(of: locale), progress: nil))
    }
  }

  /// Loads the model for `requested` with `words` as contextual strings, and says `ready`. The mic stays closed. A
  /// prepare that fails leaves nothing loaded, so a start can't go on in the language loaded before.
  @discardableResult
  func prepare(_ requested: String, words: [String]) async -> Bool {
    if capturing {
      out.send(.error(.busy, text: "a dictation is running", locale: requested))
      return false
    }
    let supported = await Self.supportedLocale(requested)
    // Same language as already loaded, by an analyzer still sound: only the words change.
    if let supported, analyzer != nil, !stale, locale?.identifier == supported.identifier {
      guard await setContext(words) else { return false }
      out.send(.ready(locale: requested))
      return true
    }
    await unload()
    guard let locale = supported else {
      out.send(.error(.localeUnsupported, text: "Apple's recognizer has no model for \(requested)", locale: requested))
      return false
    }
    guard await load(locale, words: words, answering: requested, within: Self.prepareBound) else { return false }
    out.send(.ready(locale: requested))
    return true
  }

  /// Loads a new analyzer for `locale` (nothing loaded before): its model, the words as context, its results followed.
  /// What fails is said as the answer to `requested`, the language a prepare asked for, or with no language named for a
  /// start (an error naming a language answers that language's prepare); nothing stays loaded then, also when the load
  /// takes longer than `limit` (one that comes later is let go).
  private func load(_ locale: Locale, words: [String], answering requested: String?, within limit: Duration) async -> Bool {
    let name = requested ?? locale.identifier
    let made: Made
    switch await bounded(locale, words: words, requested: name, within: limit) {
    case let .success(m)?: made = m
    case let .failure(e)?:
      out.send(.error(e.code, text: e.text, locale: requested))
      return false
    case nil:
      out.send(.error(.internal, text: "the speech model for \(name) did not load within \(limit)", locale: requested))
      return false
    }
    self.locale = locale
    self.words = words
    self.feed = Feed(format: made.format, input: made.input, out: out, keep: Self.replayWindow) { [weak self] why in
      Task { @MainActor in self?.micLost(why) }
    }
    over = .zero
    pending = ""
    suppressed = false
    follow(made)
    return true
  }

  /// An analyzer started, waiting for its input. Handed once from its load to whoever takes it: the recognizer, or the end
  /// of a load it no longer waits for, which lets it go.
  private struct Made: @unchecked Sendable {
    let analyzer: SpeechAnalyzer
    let transcriber: SpeechTranscriber
    let input: AsyncStream<AnalyzerInput>.Continuation
    let format: AVAudioFormat

    /// Not wanted: its input ends and the analyzer is ended, not waited for.
    func discard() {
      input.finish()
      let analyzer = analyzer
      Task { await analyzer.cancelAndFinishNow() }
    }
  }

  private struct NotMade: Error {
    let code: ErrorCode
    let text: String
  }

  /// Starts an analyzer for `locale`'s model, the words as context; nothing of it stays when it fails.
  private static func make(_ locale: Locale, words: [String], requested: String) async -> Result<Made, NotMade> {
    guard await installed(locale) else {
      return .failure(NotMade(code: .assetsMissing, text: "the speech model for \(requested) is not installed"))
    }
    let transcriber = transcriber(for: locale)
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
      return .failure(NotMade(code: .internal, text: "no audio format for the speech model"))
    }
    let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    do {
      try await analyzer.setContext(context(words))
      try await analyzer.prepareToAnalyze(in: copy(format))
      try await analyzer.start(inputSequence: stream)
    } catch {
      input.finish()
      // Ended as one whose finalize did not return is: waited for at most as long, then left to end by itself.
      if !(await within(finalizeBound, { await analyzer.cancelAndFinishNow() })) {
        Diagnostics.log("the analyzer that did not start did not end within \(finalizeBound): going on without it")
      }
      return .failure(NotMade(code: modelMissing(error) ? .assetsMissing : .internal, text: "the recognizer did not start: \(error)"))
    }
    return .success(Made(analyzer: analyzer, transcriber: transcriber, input: input, format: format))
  }

  /// `make`, waited for at most `limit`: nil past it, said on stderr. The load runs on by itself; an analyzer it still
  /// makes is let go once it comes.
  private func bounded(_ locale: Locale, words: [String], requested: String, within limit: Duration) async -> Result<Made, NotMade>? {
    loadsForTest += 1
    let hang = loadsForTest > 1 ? loadHangForTest : firstLoadHangForTest
    let made = await within(limit, {
      if let hang { try? await Task.sleep(for: hang) }
      return await Self.make(locale, words: words, requested: requested)
    }, late: { made in
      if case let .success(made) = made { made.discard() }
    })
    if made == nil { Diagnostics.log("a new analyzer did not load within \(limit): going on without it") }
    return made
  }

  /// `made` is the analyzer from now on: its results are the ones read, those of any analyzer before it are ignored.
  private func follow(_ made: Made) {
    analyzer = made.analyzer
    input = made.input
    stale = false
    generation += 1
    let loaded = generation
    let transcriber = made.transcriber
    results = Task { [weak self] in
      do {
        for try await result in transcriber.results {
          guard let self, self.generation == loaded else { return }
          self.received(result)
        }
        // The stream ended on its own, with no error: the recognizer no longer listens, and a dictation would wait for
        // words that never come ("no speech" forever). It is reported as a failure, which unloads it for the next
        // prepare.
        guard let self, self.generation == loaded, !Task.isCancelled else { return }
        self.failed(ResultsEnded())
      } catch {
        guard let self, self.generation == loaded, !Task.isCancelled else { return }
        self.failed(error)
      }
    }
  }

  /// In the middle of a voice capture, puts a new analyzer in the place of one whose finalize did not return: the
  /// stretch of audio still open in it would come back at the start of the next words, or take them with it (after a
  /// mute nothing is fed, so the words dropped and the next ones meet with no silence between). The new one first hears
  /// again what came after `from`, where the words just sent or dropped end, so nothing said meanwhile is lost or heard
  /// twice; its timeline starts there. The old one is let go.
  ///
  /// The load runs on its own: commands are answered meanwhile (a mute or a drop moves `from` past the words dropped, a
  /// stop or a cancel ends the capture and lets the new analyzer go once it comes); only the end of an utterance waits
  /// for it, as the new analyzer is the one to hear those words. A load that fails or takes longer than `loadBound` ends
  /// the capture with an error: the stuck analyzer can't be trusted to hear, and Atelier is told rather than left with a
  /// capture that may be deaf. It stays loaded, marked stale, and the next start replaces it.
  private func renew(_ v: Voice, from: CMTime) {
    if let renewal {
      renewal.after(from)
      return
    }
    guard capturing, voice === v, let feed, let locale, let old = analyzer else { return }
    let r = Renewal(voice: v, old: old, from: from)
    renewal = r
    let words = words
    Task { await self.renewed(r, feed: feed, locale: locale, words: words) }
  }

  private func renewed(_ r: Renewal, feed: Feed, locale: Locale, words: [String]) async {
    let loaded = await bounded(locale, words: words, requested: locale.identifier, within: Self.loadBound)
    // The capture ended meanwhile (it let the renewal go): the new analyzer is not wanted.
    guard renewal === r else {
      if case let .success(made)? = loaded { made.discard() }
      return
    }
    renewal = nil
    guard case let .success(made)? = loaded, made.format == feed.format else {
      if case let .success(made)? = loaded { made.discard() }
      let why = switch loaded {
      case nil: "a new analyzer did not load within \(Self.loadBound)"
      case let .failure(e)?: e.text
      case .success?: "the new analyzer takes another audio format"
      }
      return hearingLost("the recognizer stopped hearing: its finalize did not return, and \(why)")
    }
    results?.cancel()
    input?.finish()
    feed.retarget(made.input, from: r.from)
    follow(made)
    over = .zero
    pending = ""
    r.voice.book = UtteranceBook()
    Diagnostics.log("a new analyzer took the place of the one whose finalize did not return")
    let old = r.old
    Task {
      if !(await within(Self.finalizeBound, { await old.cancelAndFinishNow() })) {
        Diagnostics.log("the analyzer did not end within \(Self.finalizeBound): going on without it")
      }
    }
    // Words Atelier sent while the new one was loading went to the old one.
    if self.words != words { _ = await setContext(self.words) }
  }

  /// Waits for a new analyzer on its way, if any: at most `loadBound` and a moment.
  private func renewalOver() async {
    while renewal != nil { try? await Task.sleep(for: .milliseconds(10)) }
  }

  /// The capture can no longer hear: it ends, and Atelier is told why (an error that names no language is the capture's
  /// own). The analyzer stays loaded and marked stale: the next start replaces it.
  private func hearingLost(_ why: String) {
    guard capturing, let feed else { return }
    Diagnostics.log(why)
    closeCapture(feed)
    endDictation(at: feed.fedTime)
    out.send(.error(.internal, text: why))
  }

  /// Opens the audio `makeSource` gives into the prepared analyzer: `mic`, then `listening`. The source is made only
  /// once the checks pass, so a refused start never touches the audio hardware. `beforeAnnounce` runs between the
  /// source's start and the announcement (the self-test uses it to hold the announcement back).
  @discardableResult
  func start(needsMic: Bool, voice request: Start? = nil, beforeAnnounce: () -> Void = {}, _ makeSource: () -> any AudioSource) async -> Bool {
    if capturing {
      out.send(.error(.busy, text: "a dictation is running"))
      return false
    }
    // An analyzer whose finalize never came back is replaced before it hears anything more.
    if stale, let locale {
      let words = words
      await unload()
      guard await load(locale, words: words, answering: nil, within: Self.loadBound) else { return false }
    }
    guard analyzer != nil, let feed else {
      out.send(.error(.internal, text: "start before prepare"))
      return false
    }
    // Atelier asks for the microphone itself, before it starts a dictation: the helper never prompts.
    if needsMic, AVCaptureDevice.authorizationStatus(for: .audio) != .authorized {
      out.send(.error(.micDenied, text: "microphone access is not granted"))
      return false
    }
    pending = ""
    suppressed = false
    var started: Voice?
    if let request {
      // The engine will carry the voice as well as the microphone, whatever order they come in.
      host.reserveOutput()
      playback.keepOutput = true
      let endpoint = Endpoint(out: out, min: request.eou.min, max: request.eou.max, hang: request.eou.hang, trailing: request.eou.trailing,
                              longest: longestForTest ?? Endpoint.longest)
      feed.onEnergy { endpoint.window(db: $0) }
      started = Voice(endpoint: endpoint)
    }
    feed.open(keeping: request != nil)
    let source = makeSource()
    do {
      let (device, rate) = try source.start(into: feed)
      self.source = source
      capturing = true
      voice = started
      beforeAnnounce()
      // In voice mode, whether the echo canceller runs: without it, voice mode listens in half duplex.
      let echoCancelled: Bool? = started == nil ? nil : source.voiceProcessing
      if let started {
        started.device = device
        started.rate = rate
        started.voiceProcessing = source.voiceProcessing
        systemState = nil
        lateUntil = nil
      }
      let out = out
      let announcement: @Sendable () -> Void = {
        out.send(.mic(device: device, rate: rate, voiceProcessing: echoCancelled))
        out.send(.listening)
      }
      if started != nil {
        // Voice mode plays its start cue as the microphone is announced: that waits for the microphone's sound, so a
        // headset still switching profile doesn't swallow the cue. A microphone that gives no audio at all is announced
        // anyway after a while.
        let number = feed.announceOnSound(announcement)
        Task { @MainActor [feed] in
          try? await Task.sleep(for: ReadyGate.longest)
          feed.announceNow(number)
        }
      } else {
        feed.announce(announcement)
      }
      if let started {
        started.tick = Task { @MainActor [weak self] in
          while !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(40))
            await self?.checkEnd()
          }
        }
        watchSystemMute()
      }
      return true
    } catch {
      feed.close()
      feed.onEnergy(nil)
      if request != nil { releaseOutput() }
      suppressed = true
      out.send(.error(.micLost, text: "\(error)"))
      return false
    }
  }

  /// Ends a dictation keeping its words: the analyzer finalizes what it heard, the last words get a moment to settle,
  /// and whatever is still unsettled goes out as final too. Without the finalize the last words are lost. A voice
  /// capture ends with its conversation instead: the sentence in progress is dropped, never sent as a request.
  func stop() async {
    guard capturing, let analyzer, let feed else {
      out.send(.stopped(cancelled: false))
      return
    }
    if let v = voice {
      await settled(v)
      closeCapture(feed)
      endDictation(at: feed.fedTime)
      out.send(.stopped(cancelled: false))
      await finalizeUnlessStale("stop")
      return
    }
    closeCapture(feed)
    let end = feed.fedTime
    await finalize(analyzer, "stop")
    let deadline = ContinuousClock.now + Self.settle
    repeat {
      try? await Task.sleep(for: .milliseconds(20))
    } while !pending.isEmpty && ContinuousClock.now < deadline
    if !pending.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { out.sendFinal(pending) }
    endDictation(at: end)
    out.send(.stopped(cancelled: false))
  }

  /// Ends a dictation dropping what isn't final yet. The analyzer still finalizes what it heard, with its results
  /// dropped, so none of it surfaces in the next dictation.
  func cancel() async {
    guard capturing, analyzer != nil, let feed else {
      out.send(.stopped(cancelled: true))
      return
    }
    await settled(voice)
    closeCapture(feed)
    endDictation(at: feed.fedTime)
    out.send(.stopped(cancelled: true))
    await finalizeUnlessStale("cancel")
  }

  /// After a capture's end, the analyzer finalizes what it heard, so none of it comes back in the next capture; one whose
  /// finalize already did not return is replaced at the next start instead (asking it again would only wait the bound).
  private func finalizeUnlessStale(_ why: String) async {
    guard let analyzer, !stale else { return }
    await finalize(analyzer, why)
  }

  /// Stops everything, for quit or the end of stdin. A question about a language's model asked before is still answered.
  func shutdown() async {
    if let feed, capturing { closeCapture(feed) }
    host.shutdown()
    await unload()
    await assetsAnswers?.value
  }

  /// The analyzer finalizes what it heard so far, waited for at most `finalizeBound`: past it the helper goes on as if it
  /// had returned, says so on stderr (`why` names the step), and the analyzer is replaced: before the next capture, or,
  /// in the middle of a voice capture, by the step that waited (`renew`). The finalize runs on by itself; what it still
  /// yields comes too late to count twice: the step marked that audio as over (`over`, a dictation's end, the utterance
  /// book's boundary) and a result about it is dropped, and once the analyzer is replaced its results are no longer read
  /// at all. Whether it returned in time.
  @discardableResult
  private func finalize(_ analyzer: SpeechAnalyzer, _ why: String) async -> Bool {
    if finalizeHangForTest != nil, hangingForTest == nil { hangingForTest = analyzer }
    let hang = hangingForTest === analyzer ? finalizeHangForTest : nil
    let inTime = await within(Self.finalizeBound) {
      if let hang { try? await Task.sleep(for: hang) }
      try? await analyzer.finalize(through: nil)
    }
    guard !inTime else { return true }
    Diagnostics.log("finalize (\(why)) did not return within \(Self.finalizeBound): going on without it")
    if self.analyzer === analyzer { stale = true }
    return false
  }

  // MARK: Voice

  private static func ms(since start: ContinuousClock.Instant) -> Double {
    let d = ContinuousClock.now - start
    return Double(d.components.seconds) * 1000 + Double(d.components.attoseconds) / 1e15
  }

  /// Gives the words of an utterance being closed a moment to settle, at most `settle`: volatile words still to become
  /// final, or the rest of words a final settled only in part. The book is read afresh each time: results go on arriving
  /// meanwhile.
  static func waitForWords(_ book: () -> UtteranceBook) async {
    let deadline = ContinuousClock.now + settle
    repeat {
      try? await Task.sleep(for: .milliseconds(20))
    } while book().settling && ContinuousClock.now < deadline
  }

  /// Waits for an utterance being closed, or words being dropped: a command that ends or pauses the capture comes after
  /// it. Each is bounded (a finalize, the words' settling, a drop asked meanwhile), so this is too; nothing here waits
  /// for a new analyzer's load.
  private func settled(_ v: Voice?) async {
    guard let v else { return }
    while v.finalizing { try? await Task.sleep(for: .milliseconds(10)) }
  }

  /// Called every 40 ms during a voice capture: ends the utterance once its silence is long enough, or its words have
  /// stopped changing.
  private func checkEnd() async {
    // While a new analyzer is on its way, the words are its own to settle: the utterance ends once it hears them.
    guard let v = voice, !v.finalizing, renewal == nil, capturing, !v.muted else { return }
    let latest = v.book.pendingText.isEmpty ? v.book.lastFinalText : v.book.pendingText
    guard let speechEnd = v.endpoint.due(at: Endpoint.now(), endsSentence: Endpoint.endsSentence(latest), trailsOff: v.endpoint.trailsOff(latest),
                                         words: v.book.heardText) else { return }
    await endUtterance(v, speechEnd: speechEnd)
  }

  /// The utterance is over: the analyzer finalizes what it heard, the last words get a moment to settle, and the words go
  /// out as one `utterance`. Noise with no words ends silently. The analyzer carries on with whatever comes next.
  private func endUtterance(_ v: Voice, speechEnd: Double) async {
    guard renewal == nil, let analyzer, let feed, !v.finalizing else { return }
    v.finalizing = true
    // Speech that starts while this one settles is announced once this one is out.
    v.endpoint.hold()
    defer {
      v.finalizing = false
      v.endpoint.release()
    }
    v.endpoint.reset()
    let began = ContinuousClock.now
    let end = feed.fedTime
    // Where the silence began on the analyzer's timeline: the audio fed so far, less the silence waited since.
    let boundary = max(0, end.seconds - (Endpoint.now() - speechEnd) / 1000)
    let inTime = await finalize(analyzer, "utterance end")
    if let finalizeDelayForTest { try? await Task.sleep(for: finalizeDelayForTest) }
    await Self.waitForWords { v.book }
    guard voice === v else { return }
    let text = v.book.close(boundary: boundary)
    pending = v.book.pendingText
    over = end
    if !text.isEmpty { out.send(.utterance(text: text, speechEnd: speechEnd, finalizeMs: Self.ms(since: began))) }
    // The words sent may run past `end` (volatile words taken whole, over words said while the finalize was awaited): the
    // analyzer put in the stuck one's place hears what came after them.
    if !inTime { renew(v, from: CMTimeMaximum(end, CMTime(seconds: v.book.closedThrough, preferredTimescale: end.timescale))) }
    await dropsAsked(v)
  }

  /// Closes or reopens the microphone for real, with the capture still running: no `stopped`, the helper still counts as
  /// listening. A mute in the middle of an utterance drops its words, so a sentence cut by a mute never becomes a
  /// request; only `send` (the release of hold-to-talk) ends it and sends it first. An app's mute is set on the system
  /// too, so the system's gesture (an AirPods stem press) toggles from the app's state. Answered with `muted`, also when
  /// nothing changes: the app's unmute once the microphone gives sound again (`ReadyGate`, within 2.5 s; sooner if the
  /// next mute or the stop closes it first), since a headset switching profile as it reopens loses what plays meanwhile
  /// and Atelier plays its unmute cue on the answer. The system's own unmute is answered at once: the headset makes its
  /// own sound, and the words said right after it are the person's. A mute while the start's `mic` and `listening` still
  /// wait for the microphone's sound sends them first: the capture is on, only closed.
  private func mute(_ on: Bool, by who: MuteSource, send: Bool = false) async {
    guard capturing, let v = voice else {
      out.send(.muted(on, by: who))
      return
    }
    await settled(v)
    if on, send, !v.muted {
      // The words go out settled by the analyzer that hears them: a new one on its way takes them over first.
      await renewalOver()
      await settled(v)
      if capturing, voice === v, v.endpoint.isSpeaking { await endUtterance(v, speechEnd: v.endpoint.speechEnd) }
    }
    guard capturing, voice === v, let feed, let source else {
      out.send(.muted(on, by: who))
      return
    }
    var waiting: Int?
    if v.muted != on {
      if on {
        feed.close(announcing: true)
        if !send { await dropUtterance(v) }
        do { try source.suspend() } catch { return micLost("the microphone did not close: \(error)") }
        v.muted = true
      } else {
        feed.open(keeping: true)
        do { try source.resume() } catch { return micLost("the microphone did not reopen: \(error)") }
        // The app's unmute is answered once the microphone gives sound, before that sound's first level; the levels
        // flow from now on all the same.
        if who == .app {
          let out = out
          waiting = feed.announceOnSound(orOnClose: true) { out.send(.muted(false, by: .app)) }
        }
        feed.announce {}
        v.muted = false
        lateFor(Self.reopenEchoWindow)
      }
    }
    if who == .app { setSystemMute(on) }
    guard let number = waiting else { return out.send(.muted(on, by: who)) }
    Task { @MainActor [feed] in
      try? await Task.sleep(for: ReadyGate.longest)
      feed.announceNow(number)
    }
  }

  /// Sets the system's mute to the app's. With the microphone open, reports against it are late ones for a moment; set
  /// while it is closed, they are once it opens again.
  private func setSystemMute(_ on: Bool) {
    guard let systemMute else { return }
    systemState = on
    if !(voice?.muted ?? true) { lateFor(Self.echoWindow) }
    systemMute.set(on)
  }

  /// Reports against the app's state are late ones for `window` from now, or longer if they already were.
  private func lateFor(_ window: Duration) {
    let until = ContinuousClock.now + window
    lateUntil = lateUntil.map { max($0, until) } ?? until
  }

  /// The system's mute changed: the person's gesture, unless it says what the capture already knows (an echo) or comes
  /// against the app's state while reports are late ones (M pressed twice quickly, a mute reported as the next unmute or
  /// held Space opens the microphone). A late one is answered by setting the app's state on the system again, so the
  /// system and its headset show what the app does.
  private func systemMuted(_ muted: Bool) async {
    if muted == systemState { return }
    if let known = systemState, let until = lateUntil, ContinuousClock.now <= until, voice.map({ !$0.muted }) ?? false {
      Diagnostics.log("system mute: a late report (muted \(muted)) ignored, the app's state (muted \(known)) set again")
      systemMute?.set(known)
      return
    }
    systemState = muted
    await mute(muted, by: .system)
  }

  /// Drops the words of the utterance in progress: what the recognizer heard up to now, and what it has yet to say
  /// about that audio, never reaches an utterance.
  private func dropUtterance(_ v: Voice) async {
    guard voice === v, analyzer != nil, let feed else { return }
    let end = feed.fedTime
    // An utterance being closed goes out first: what was heard up to now is dropped once it is.
    if v.finalizing {
      v.dropThrough = CMTimeMaximum(v.dropThrough ?? end, end)
      return
    }
    v.finalizing = true
    defer { v.finalizing = false }
    await drop(v, through: end)
    await dropsAsked(v)
  }

  /// Drops asked while the capture's closing was held (a reply that started in half duplex, an echo canceller lost)
  /// apply once it is over, a new utterance's `speechStart` still held: the words they drop are never announced. They
  /// belong to their capture: once it has ended (the microphone lost while a drop's finalize was awaited) they end with
  /// it.
  private func dropsAsked(_ v: Voice) async {
    while voice === v, let through = v.dropThrough {
      v.dropThrough = nil
      await drop(v, through: through)
    }
  }

  /// Drops the words heard through `end`, with the capture's closing held (`finalizing`). Nothing for a capture that has
  /// ended: what it would set (`over`, `pending`) is the next capture's by then.
  private func drop(_ v: Voice, through end: CMTime) async {
    guard voice === v, let analyzer else { return }
    v.endpoint.reset()
    _ = v.book.close(boundary: end.seconds)
    pending = ""
    over = end
    // A new analyzer on its way starts after the words dropped; the stuck one is not asked to finalize again.
    if let renewal { return renewal.after(end) }
    if !(await finalize(analyzer, "words dropped")) { renew(v, from: end) }
  }

  /// Without an echo canceller the microphone would take the voice for the person: while a reply plays, the capture
  /// hears nothing (half duplex), and the words in progress when it starts are dropped. The person interrupts the voice
  /// by other means then (a click, a key, the system's mute gesture).
  private func voiceBusy(_ busy: Bool) {
    guard capturing, let v = voice, let feed, let source, !source.voiceProcessing else { return }
    feed.gate(busy)
    if busy, !v.muted { Task { await self.dropUtterance(v) } }
  }

  /// The engine was built again and the echo canceller came or went with it (a device that refuses it plugged in, or
  /// unplugged): Atelier is told with a new `mic`, naming the device in use now, and the capture's ears follow the voice
  /// that plays now, as half duplex wants. A reply already playing is not heard from now on, and the words in progress
  /// are dropped, as when one starts.
  func voiceProcessingChanged() {
    guard capturing, let v = voice, let feed, let source else { return }
    let on = source.voiceProcessing
    guard on != v.voiceProcessing else { return }
    v.voiceProcessing = on
    if let now = source.current {
      v.device = now.device
      v.rate = now.rate
    }
    out.send(.mic(device: v.device, rate: v.rate, voiceProcessing: on))
    let deaf = !on && playback.voicePlaying
    feed.gate(deaf)
    if deaf, !v.muted { Task { await self.dropUtterance(v) } }
  }

  /// The system's own input-mute gesture (an AirPods stem press) mutes and unmutes like the command does.
  private func watchSystemMute() {
    systemMute?.watch { [weak self] muted in
      Task { await self?.systemMuted(muted) }
    }
  }

  private func unwatchSystemMute() {
    systemMute?.unwatch()
  }

  @discardableResult
  private func setContext(_ words: [String]) async -> Bool {
    guard let analyzer else { return true }
    do {
      try await analyzer.setContext(Self.context(words))
      self.words = words
      return true
    } catch {
      out.send(.error(.internal, text: "the words were not taken: \(error)"))
      return false
    }
  }

  private func closeCapture(_ feed: Feed) {
    capturing = false
    // A new analyzer still on its way is let go once it comes: the stale one stays, and the next start replaces it.
    renewal = nil
    if let voice {
      // The voice capture is over; `voice` stays until the dictation's end so the last words still count as its own.
      // The engine stops wanting its player before the source closes, so closing the microphone is the one rebuild.
      voice.tick?.cancel()
      playback.keepOutput = false
      if playback.isIdle { host.dropOutputWish() }
      if voice.muted { setSystemMute(false) }
      unwatchSystemMute()
      feed.gate(false)
    }
    source?.stop()
    source = nil
    feed.close()
    feed.onEnergy(nil)
    if voice != nil { releaseOutput() }
  }

  /// The engine no longer has to stay up for the voice: it goes once nothing plays.
  private func releaseOutput() {
    playback.keepOutput = false
    if playback.isIdle { host.closeOutput() }
  }

  private func endDictation(at end: CMTime) {
    voice = nil
    pending = ""
    suppressed = true
    over = end
  }

  private func received(_ result: SpeechTranscriber.Result) {
    if suppressed { return }
    if CMTimeCompare(over, .zero) > 0, CMTimeCompare(result.range.end, over) <= 0 { return }
    let text = String(result.text.characters)
    if let voice {
      // Voice mode sorts the words into utterances by audio time (UtteranceBook).
      let (start, end) = (result.range.start.seconds, result.range.end.seconds)
      if result.isFinal {
        voice.book.final(text, start: start, end: end)
      } else {
        voice.book.volatile(text, start: start, end: end)
        out.send(.volatile(text: text))
      }
      pending = voice.book.pendingText
      return
    }
    if result.isFinal {
      pending = ""
      if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { out.sendFinal(text) }
    } else {
      pending = text
      out.send(.volatile(text: text))
    }
  }

  private struct ResultsEnded: Error, CustomStringConvertible {
    var description: String { "its results ended" }
  }

  /// The transcriber's results ended, in an error or on their own: capture closes and nothing stays loaded; the next
  /// prepare loads anew.
  private func failed(_ error: any Error) {
    if let feed, capturing { closeCapture(feed) }
    voice = nil
    generation += 1
    analyzer = nil
    feed = nil
    input?.finish()
    input = nil
    locale = nil
    out.send(.error(.internal, text: "the recognizer stopped: \(error)"))
  }

  private func micRestarted() {
    guard capturing else { return }
    out.send(.micRestarted)
  }

  /// The mic went away for good mid-dictation: capture closes, what wasn't final is dropped, Atelier is told why.
  private func micLost(_ why: String) {
    guard capturing, let feed else {
      // The audio output alone (a voice playing, nothing listening): what was playing ends, so nobody waits on it.
      if !playback.isIdle {
        out.send(.error(.internal, text: why))
        playback.stop()
      }
      return
    }
    closeCapture(feed)
    endDictation(at: feed.fedTime)
    out.send(.error(.micLost, text: why))
    if let analyzer, !stale { Task { await self.finalize(analyzer, "microphone lost") } }
  }

  private func install(_ locale: String) {
    guard !installing.contains(locale) else { return }
    installing.insert(locale)
    Task {
      await Assets.install(locale, out: out)
      installing.remove(locale)
    }
  }

  /// Nothing loaded from now on. The analyzer's end is waited for as a finalize is, at most `finalizeBound`: one whose
  /// finalize never came back may not end either, and its results are no longer read anyway.
  private func unload() async {
    generation += 1
    results?.cancel()
    results = nil
    input?.finish()
    input = nil
    feed = nil
    locale = nil
    stale = false
    if let analyzer {
      self.analyzer = nil
      if !(await within(Self.finalizeBound, { await analyzer.cancelAndFinishNow() })) {
        Diagnostics.log("the analyzer did not end within \(Self.finalizeBound): going on without it")
      }
    }
  }

  /// The analyzer refused for lack of a model: removed by macOS since the check, or not usable by this process.
  private static func modelMissing(_ error: any Error) -> Bool {
    guard let e = error as? SFSpeechError else { return false }
    return e.code == .noModel || e.code == .assetLocaleNotAllocated
  }

  /// The words as contextual strings. SpeechTranscriber currently ignores them (DictationTranscriber reads them); they
  /// are sent anyway, so a recognizer that honors them gets them.
  private static func context(_ words: [String]) -> AnalysisContext {
    let context = AnalysisContext()
    context.contextualStrings[.general] = words
    return context
  }

  /// A format of its own for the analyzer's actor: the one kept here stays with the feed.
  private static func copy(_ format: AVAudioFormat) -> AVAudioFormat {
    AVAudioFormat(streamDescription: format.streamDescription) ?? format
  }
}

/// Runs `work` on its own and waits for it at most `limit`: its value when it ended in time, nil past the limit. Then the
/// caller goes on and the work runs on by itself; its value, whenever it comes, resumes nothing (the first of the two
/// settles the wait) and goes to `late`, so what it made can be let go.
func within<T: Sendable>(_ limit: Duration, _ work: @escaping @Sendable () async -> T,
                         late: @escaping @Sendable (T) async -> Void = { _ in }) async -> T? {
  await withCheckedContinuation { (done: CheckedContinuation<T?, Never>) in
    let wait = Once(done)
    let timer = Task {
      do { try await Task.sleep(for: limit) } catch { return }
      wait.settle(nil)
    }
    Task {
      let value = await work()
      timer.cancel()
      if !wait.settle(value) { await late(value) }
    }
  }
}

/// `within` for work with no value: true when it ended in time.
func within(_ limit: Duration, _ work: @escaping @Sendable () async -> Void) async -> Bool {
  await within(limit, { await work(); return true }) ?? false
}

/// A wait settled once, by whichever side comes first.
private final class Once<T: Sendable>: @unchecked Sendable {
  private let lock = NSLock()
  private var waiting: CheckedContinuation<T?, Never>?
  init(_ waiting: CheckedContinuation<T?, Never>) { self.waiting = waiting }
  /// Whether this settled the wait (false: the other side had already).
  @discardableResult
  func settle(_ value: T?) -> Bool {
    let waiting: CheckedContinuation<T?, Never>? = lock.withLock {
      defer { self.waiting = nil }
      return self.waiting
    }
    waiting?.resume(returning: value)
    return waiting != nil
  }
}

/// The system's input mute for this app: the gesture that mutes (an AirPods stem press) and the state macOS keeps.
@MainActor
protocol SystemMute: AnyObject {
  /// `changed` gets the new state, on the main actor, each time the person mutes or unmutes with the system's gesture.
  func watch(_ changed: @escaping @MainActor @Sendable (Bool) -> Void)
  func unwatch()
  /// Sets the state the system keeps, so its gesture toggles from where the app is.
  func set(_ muted: Bool)
}

/// The real one, through AVAudioApplication.
@MainActor
final class AppSystemMute: SystemMute {
  func watch(_ changed: @escaping @MainActor @Sendable (Bool) -> Void) {
    try? AVAudioApplication.shared.setInputMuteStateChangeHandler(Self.handler(changed))
  }

  /// The handler the system calls, on a thread of its own. It is made outside the main actor: a closure made on it would
  /// belong to it, and the system calling it from elsewhere would stop the helper. The change goes to the main actor.
  nonisolated static func handler(_ changed: @escaping @MainActor @Sendable (Bool) -> Void) -> @Sendable (Bool) -> Bool {
    { muted in
      Task { @MainActor in changed(muted) }
      return true
    }
  }

  func unwatch() {
    try? AVAudioApplication.shared.setInputMuteStateChangeHandler(nil)
  }

  func set(_ muted: Bool) {
    try? AVAudioApplication.shared.setInputMuted(muted)
  }
}
