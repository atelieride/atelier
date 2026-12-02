// Apple's speech models: whether a language's is installed, and installing it when Atelier asks. macOS downloads and
// keeps them (they are its own, shared by every app); the helper never installs one by itself.
import Foundation
import Speech

@MainActor
enum Assets {
  /// How often an install reports its progress, at most.
  private static let progressEvery: Duration = .milliseconds(500)

  static func state(of requested: String) async -> AssetState {
    guard let locale = await Recognizer.supportedLocale(requested) else { return .unsupported }
    if await Recognizer.installed(locale) { return .installed }
    switch await AssetInventory.status(forModules: [Recognizer.transcriber(for: locale)]) {
    case .installed: return .installed
    // A download macOS runs for someone else is not one Atelier can follow: the model is there to install.
    case .supported, .downloading: return .supported
    case .unsupported: return .unsupported
    @unknown default: return .unsupported
    }
  }

  /// Installs `requested`'s model: `installing` with its progress, then `installed`, or an error. The language is
  /// reserved for this app first, even when macOS already has its model: a model another app installed may serve
  /// unreserved, but only a reservation keeps it usable (and kept) for the helper. Only this command reserves; the
  /// `assets` query and `prepare` never do.
  static func install(_ requested: String, out: Output) async {
    guard let locale = await Recognizer.supportedLocale(requested) else {
      out.send(.error(.localeUnsupported, text: "Apple's recognizer has no model for \(requested)", locale: requested))
      return
    }
    do {
      try await AssetInventory.reserve(locale: locale)
    } catch {
      out.send(.error(.internal, text: await reserveRefused(requested, error), locale: requested))
      return
    }
    do {
      guard let request = try await AssetInventory.assetInstallationRequest(supporting: [Recognizer.transcriber(for: locale)]) else {
        out.send(.assets(locale: requested, state: .installed, progress: nil))
        return
      }
      let progress = request.progress
      out.send(.assets(locale: requested, state: .installing, progress: progress.fractionCompleted))
      // On the main actor, like this function: once cancelled below, it never sends after `installed`.
      let reporter = Task {
        while true {
          try? await Task.sleep(for: progressEvery)
          if Task.isCancelled { return }
          out.send(.assets(locale: requested, state: .installing, progress: progress.fractionCompleted))
        }
      }
      defer { reporter.cancel() }
      try await request.downloadAndInstall()
      reporter.cancel()
      out.send(.assets(locale: requested, state: .installed, progress: nil))
    } catch {
      out.send(.error(.internal, text: "the speech model for \(requested) was not installed: \(error)", locale: requested))
    }
  }

  /// Why a reservation was refused, in words: macOS allows each app a few languages (`maximumReservedLocales`).
  private static func reserveRefused(_ requested: String, _ error: any Error) async -> String {
    let limit = AssetInventory.maximumReservedLocales
    let reserved = await AssetInventory.reservedLocales
    let full = (error as? SFSpeechError)?.code == .tooManyAssetLocalesAllocated || reserved.count >= limit
    if full {
      let names = reserved.map { $0.identifier(.bcp47) }.sorted().joined(separator: ", ")
      return "macOS lets an app keep \(limit) speech languages and all are taken (\(names)): \(requested) was not reserved"
    }
    return "the speech model for \(requested) could not be reserved: \(error)"
  }
}
