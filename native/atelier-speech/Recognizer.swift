// The recognizer: one SpeechTranscriber in one SpeechAnalyzer, prepared ahead with the mic closed, so a dictation
// starts listening at once. The analyzer and its input stay up across dictations; a dictation only opens and closes
// the audio that flows into it.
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
  /// Where the volatile words begin on the analyzer's timeline (voice mode).
  private var pendingStart: CMTime = .zero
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
    /// The settled words of the utterance in progress.
    var finals: [String] = []
    var finalizing = false
    var muted = false
    init(endpoint: Endpoint) { self.endpoint = endpoint }
  }

  /// How long a stop waits for the last words to settle once the analyzer has finalized.
  private static let settle: Duration = .milliseconds(400)

  init(out: Output, host: AudioHost = AudioHost()) {
    self.out = out
    self.host = host
    playback = Playback(host: host, out: out)
    host.restarted = { [weak self] in self?.micRestarted() }
    host.lost = { [weak self] in self?.micLost($0) }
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
    case let .assets(locale): out.send(.assets(locale: locale, state: await Assets.state(of: locale), progress: nil))
    case let .installAssets(locale): install(locale)
    case .mute: await mute(true, by: .app)
    case .unmute: await mute(false, by: .app)
    case .play, .playEnd, .stopPlayback, .say, .voices: playback.handle(command)
    case .quit: break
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
    // Same language as already loaded: only the words change.
    if let supported, analyzer != nil, locale?.identifier == supported.identifier {
      guard await setContext(words) else { return false }
      out.send(.ready(locale: requested))
      return true
    }
    await unload()
    guard let locale = supported else {
      out.send(.error(.localeUnsupported, text: "Apple's recognizer has no model for \(requested)", locale: requested))
      return false
    }
    guard await Self.installed(locale) else {
      out.send(.error(.assetsMissing, text: "the speech model for \(requested) is not installed", locale: requested))
      return false
    }
    let transcriber = Self.transcriber(for: locale)
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
      out.send(.error(.internal, text: "no audio format for the speech model", locale: requested))
      return false
    }
    let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    do {
      try await analyzer.setContext(Self.context(words))
      try await analyzer.prepareToAnalyze(in: Self.copy(format))
      try await analyzer.start(inputSequence: stream)
    } catch {
      input.finish()
      await analyzer.cancelAndFinishNow()
      out.send(.error(Self.modelMissing(error) ? .assetsMissing : .internal, text: "the recognizer did not start: \(error)", locale: requested))
      return false
    }
    self.locale = locale
    self.analyzer = analyzer
    self.input = input
    self.feed = Feed(format: format, input: input, out: out) { [weak self] why in
      Task { @MainActor in self?.micLost(why) }
    }
    over = .zero
    pending = ""
    suppressed = false
    generation += 1
    let loaded = generation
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
    out.send(.ready(locale: requested))
    return true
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
      let endpoint = Endpoint(out: out, min: request.eou.min, max: request.eou.max)
      feed.onEnergy { endpoint.window(db: $0) }
      started = Voice(endpoint: endpoint)
    }
    feed.open()
    let source = makeSource()
    do {
      let (device, rate) = try source.start(into: feed)
      self.source = source
      capturing = true
      voice = started
      beforeAnnounce()
      feed.announce {
        out.send(.mic(device: device, rate: rate))
        out.send(.listening)
      }
      if let started {
        started.tick = Task { @MainActor [weak self] in
          while !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(40))
            await self?.checkEnd()
          }
        }
        if needsMic { watchSystemMute() }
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
  /// and whatever is still unsettled goes out as final too. Without the finalize the last words are lost.
  func stop() async {
    guard capturing, let analyzer, let feed else {
      out.send(.stopped(cancelled: false))
      return
    }
    let ended = voice
    await settled(ended)
    let speechEnd = ended?.endpoint.speechEnd ?? 0
    closeCapture(feed)
    let end = feed.fedTime
    let began = ContinuousClock.now
    try? await analyzer.finalize(through: nil)
    let deadline = ContinuousClock.now + Self.settle
    repeat {
      try? await Task.sleep(for: .milliseconds(20))
    } while !pending.isEmpty && ContinuousClock.now < deadline
    if let ended {
      // A voice capture's last words go out as the utterance they were part of.
      let text = words(of: ended)
      if !text.isEmpty { out.send(.utterance(text: text, speechEnd: speechEnd, finalizeMs: Self.ms(since: began))) }
    } else if !pending.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      out.sendFinal(pending)
    }
    endDictation(at: end)
    out.send(.stopped(cancelled: false))
  }

  /// Ends a dictation dropping what isn't final yet. The analyzer still finalizes what it heard, with its results
  /// dropped, so none of it surfaces in the next dictation.
  func cancel() async {
    guard capturing, let analyzer, let feed else {
      out.send(.stopped(cancelled: true))
      return
    }
    await settled(voice)
    closeCapture(feed)
    endDictation(at: feed.fedTime)
    out.send(.stopped(cancelled: true))
    try? await analyzer.finalize(through: nil)
  }

  /// Stops everything, for quit or the end of stdin.
  func shutdown() async {
    if let feed, capturing { closeCapture(feed) }
    host.shutdown()
    await unload()
  }

  // MARK: Voice

  private static func ms(since start: ContinuousClock.Instant) -> Double {
    let d = ContinuousClock.now - start
    return Double(d.components.seconds) * 1000 + Double(d.components.attoseconds) / 1e15
  }

  /// An utterance's words: what settled, then what is still volatile.
  nonisolated static func merge(finals: [String], pending: String) -> String {
    (finals + [pending]).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: " ")
  }

  /// The words of the utterance in progress: what settled, then what is still volatile.
  private func words(of voice: Voice) -> String {
    Self.merge(finals: voice.finals, pending: pending)
  }

  /// Waits for an utterance being finalized by the timer: a command that ends or pauses the capture comes after it.
  private func settled(_ v: Voice?) async {
    guard let v else { return }
    while v.finalizing { try? await Task.sleep(for: .milliseconds(10)) }
  }

  /// Called every 40 ms during a voice capture: ends the utterance once its silence is long enough.
  private func checkEnd() async {
    guard let v = voice, !v.finalizing, capturing, !v.muted else { return }
    let latest = pending.isEmpty ? (v.finals.last ?? "") : pending
    guard let speechEnd = v.endpoint.due(at: Endpoint.now(), endsSentence: Endpoint.endsSentence(latest)) else { return }
    await endUtterance(v, speechEnd: speechEnd)
  }

  /// The utterance is over: the analyzer finalizes what it heard, the last words get a moment to settle, and the words go
  /// out as one `utterance`. Noise with no words ends silently. The analyzer carries on with whatever comes next.
  private func endUtterance(_ v: Voice, speechEnd: Double) async {
    guard let analyzer, let feed, !v.finalizing else { return }
    v.finalizing = true
    defer { v.finalizing = false }
    v.endpoint.reset()
    let began = ContinuousClock.now
    let end = feed.fedTime
    // The utterance is what stood when it ended, plus what settles of it: speech that resumes meanwhile is the next one.
    let heard = pending
    try? await analyzer.finalize(through: nil)
    let deadline = ContinuousClock.now + Self.settle
    repeat {
      try? await Task.sleep(for: .milliseconds(20))
    } while !pending.isEmpty && !v.endpoint.isSpeaking && ContinuousClock.now < deadline
    guard voice === v else { return }
    let resumed = v.endpoint.isSpeaking
    let text = Self.merge(finals: Array(v.finals), pending: resumed ? heard : pending)
    v.finals = []
    // Speech under way again keeps its volatile words for the next utterance.
    if !resumed { pending = "" }
    over = end
    if !text.isEmpty { out.send(.utterance(text: text, speechEnd: speechEnd, finalizeMs: Self.ms(since: began))) }
  }

  /// Closes or reopens the microphone for real, with the capture still running: no `stopped`, the helper still counts as
  /// listening. A mute in the middle of an utterance ends it first. Answered with `muted`, also when nothing changes.
  private func mute(_ on: Bool, by who: MuteSource) async {
    guard capturing, let v = voice, let feed, let source else {
      out.send(.muted(on, by: who))
      return
    }
    await settled(v)
    if v.muted != on {
      if on {
        if v.endpoint.isSpeaking { await endUtterance(v, speechEnd: v.endpoint.speechEnd) }
        feed.close()
        do { try source.suspend() } catch { return micLost("the microphone did not close: \(error)") }
        v.muted = true
      } else {
        feed.open()
        do { try source.resume() } catch { return micLost("the microphone did not reopen: \(error)") }
        feed.announce {}
        v.muted = false
      }
    }
    out.send(.muted(on, by: who))
  }

  /// The system's own input-mute gesture (an AirPods stem press) mutes and unmutes like the command does.
  private func watchSystemMute() {
    try? AVAudioApplication.shared.setInputMuteStateChangeHandler { [weak self] muted in
      Task { @MainActor in await self?.mute(muted, by: .system) }
      return true
    }
  }

  private func unwatchSystemMute() {
    try? AVAudioApplication.shared.setInputMuteStateChangeHandler(nil)
  }

  @discardableResult
  private func setContext(_ words: [String]) async -> Bool {
    guard let analyzer else { return true }
    do {
      try await analyzer.setContext(Self.context(words))
      return true
    } catch {
      out.send(.error(.internal, text: "the words were not taken: \(error)"))
      return false
    }
  }

  private func closeCapture(_ feed: Feed) {
    capturing = false
    if let voice {
      // The voice capture is over; `voice` stays until the dictation's end so the last words still count as its own.
      // The engine stops wanting its player before the source closes, so closing the microphone is the one rebuild.
      voice.tick?.cancel()
      playback.keepOutput = false
      if playback.isIdle { host.dropOutputWish() }
      unwatchSystemMute()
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
      // Voice mode keeps the settled words for the utterance. A final of punctuation alone (the recognizer's mark for
      // the silence after the words) settles nothing, and one that starts after the volatile words began leaves them
      // standing: the words are still the latest volatile text.
      if result.isFinal {
        guard text.contains(where: { $0.isLetter || $0.isNumber }) else { return }
        if CMTimeCompare(result.range.start, pendingStart) <= 0 { pending = "" }
        voice.finals.append(text)
      } else {
        pending = text
        pendingStart = result.range.start
        out.send(.volatile(text: text))
      }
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
    if let analyzer { Task { try? await analyzer.finalize(through: nil) } }
  }

  private func install(_ locale: String) {
    guard !installing.contains(locale) else { return }
    installing.insert(locale)
    Task {
      await Assets.install(locale, out: out)
      installing.remove(locale)
    }
  }

  private func unload() async {
    generation += 1
    results?.cancel()
    results = nil
    input?.finish()
    input = nil
    feed = nil
    locale = nil
    if let analyzer {
      self.analyzer = nil
      await analyzer.cancelAndFinishNow()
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
