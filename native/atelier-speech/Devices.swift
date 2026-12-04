// The audio devices and formats a voice-processing failure names on stderr: what the system's default input and output
// are, and what the engine asked of them; and the ids voice processing's memory keeps them by. Only properties are read:
// no device is opened.
import AVFoundation
import CoreAudio

/// A default audio device as Core Audio describes it.
struct AudioDevice: Equatable {
  let name: String
  /// How it is attached: built-in, bluetooth, usb, virtual, aggregate…
  let transport: String
  /// Its nominal sample rate, in Hz.
  let rate: Double
  /// Its channels on the side asked for (input or output).
  let channels: Int

  /// The system's default input or output device; nil when there is none.
  static func systemDefault(input: Bool) -> AudioDevice? {
    guard let id = defaultID(input: input) else { return nil }
    return AudioDevice(name: string(id, kAudioObjectPropertyName) ?? "unnamed", transport: transport(id), rate: rate(id),
                       channels: channels(id, scope: input ? kAudioObjectPropertyScopeInput : kAudioObjectPropertyScopeOutput))
  }

  private static func defaultID(input: Bool) -> AudioObjectID? {
    var a = address(input ? kAudioHardwarePropertyDefaultInputDevice : kAudioHardwarePropertyDefaultOutputDevice)
    var id = AudioObjectID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &size, &id) == noErr,
      id != AudioObjectID(kAudioObjectUnknown)
    else { return nil }
    return id
  }

  /// The system's default input and output devices together, by their unique ids (stable while a device stays attached,
  /// whatever profile or rate it switches to); nil when either is missing or has no id.
  static func defaultsKey() -> String? {
    guard let input = defaultID(input: true).flatMap({ string($0, kAudioDevicePropertyDeviceUID) }),
      let output = defaultID(input: false).flatMap({ string($0, kAudioDevicePropertyDeviceUID) })
    else { return nil }
    return "\(input)\n\(output)"
  }

  /// “AirPods Pro” (bluetooth, 24000 Hz, 1 ch)
  var text: String { "“\(name)” (\(transport), \(Int(rate)) Hz, \(channels) ch)" }

  private static func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
  }

  private static func string(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
    var a = address(selector)
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    let status = withUnsafeMutablePointer(to: &value) { AudioObjectGetPropertyData(id, &a, 0, nil, &size, $0) }
    guard status == noErr, let value else { return nil }
    return value.takeRetainedValue() as String
  }

  private static func transport(_ id: AudioObjectID) -> String {
    var a = address(kAudioDevicePropertyTransportType)
    var value: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    guard AudioObjectGetPropertyData(id, &a, 0, nil, &size, &value) == noErr else { return "unknown" }
    switch value {
    case kAudioDeviceTransportTypeBuiltIn: return "built-in"
    case kAudioDeviceTransportTypeBluetooth: return "bluetooth"
    case kAudioDeviceTransportTypeBluetoothLE: return "bluetooth LE"
    case kAudioDeviceTransportTypeUSB: return "usb"
    case kAudioDeviceTransportTypeVirtual: return "virtual"
    case kAudioDeviceTransportTypeAggregate, kAudioDeviceTransportTypeAutoAggregate: return "aggregate"
    case kAudioDeviceTransportTypeHDMI: return "hdmi"
    case kAudioDeviceTransportTypeDisplayPort: return "displayport"
    case kAudioDeviceTransportTypeAirPlay: return "airplay"
    case kAudioDeviceTransportTypeContinuityCaptureWired, kAudioDeviceTransportTypeContinuityCaptureWireless: return "continuity"
    default: return "other"
    }
  }

  private static func rate(_ id: AudioObjectID) -> Double {
    var a = address(kAudioDevicePropertyNominalSampleRate)
    var value: Float64 = 0
    var size = UInt32(MemoryLayout<Float64>.size)
    return AudioObjectGetPropertyData(id, &a, 0, nil, &size, &value) == noErr ? value : 0
  }

  private static func channels(_ id: AudioObjectID, scope: AudioObjectPropertyScope) -> Int {
    var a = address(kAudioDevicePropertyStreamConfiguration, scope)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(id, &a, 0, nil, &size) == noErr, size > 0 else { return 0 }
    let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
    defer { raw.deallocate() }
    guard AudioObjectGetPropertyData(id, &a, 0, nil, &size, raw) == noErr else { return 0 }
    return UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self)).reduce(0) { $0 + Int($1.mNumberChannels) }
  }
}

/// Why an engine with voice processing did not build: the step that failed, the devices and the engine's formats at that
/// moment, and whether voice processing's two client sides (what the microphone gives the engine, what the engine gives
/// the speaker) were asked for different formats.
struct VoiceProcessingFailure: Error, CustomStringConvertible {
  let step: String
  let error: String
  let report: String
  let formatsDiffer: Bool

  init(step: String, error: any Error, report: String, formatsDiffer: Bool) {
    self.step = step
    let e = error as NSError
    // Cocoa's own text names the domain and the code already; another error's gets them added.
    self.error = e.localizedDescription.contains("\(e.code)") ? e.localizedDescription : "\(e.localizedDescription) (\(e.domain) \(e.code))"
    self.report = report
    self.formatsDiffer = formatsDiffer
  }

  var description: String { "\(step) failed: \(error); \(report)" }

  /// 24000 Hz 1 ch
  static func text(_ format: AVAudioFormat) -> String { "\(Int(format.sampleRate)) Hz \(format.channelCount) ch" }

  /// The devices and the engine's formats on each side of its input and output nodes, as one line.
  static func report(input: AudioDevice?, output: AudioDevice?, micHardware: AVAudioFormat?, micClient: AVAudioFormat?,
                     speakerClient: AVAudioFormat?, speakerHardware: AVAudioFormat?) -> String {
    let side = { (f: AVAudioFormat?) in f.map(text) ?? "none" }
    return "input \(input?.text ?? "none"), output \(output?.text ?? "none"); engine: microphone \(side(micHardware)) → client "
      + "\(side(micClient)), speaker client \(side(speakerClient)) → \(side(speakerHardware))"
  }

  /// Whether the microphone's client side and the speaker's differ in rate or channels.
  static func differ(_ mic: AVAudioFormat, _ speaker: AVAudioFormat) -> Bool {
    mic.sampleRate != speaker.sampleRate || mic.channelCount != speaker.channelCount
  }

  /// The format to give the speaker's client side so it matches the microphone's; nil when they already match.
  static func matched(mic: AVAudioFormat, speaker: AVAudioFormat) -> AVAudioFormat? {
    guard differ(mic, speaker), mic.sampleRate > 0, mic.channelCount > 0 else { return nil }
    return AVAudioFormat(standardFormatWithSampleRate: mic.sampleRate, channels: mic.channelCount)
  }
}
