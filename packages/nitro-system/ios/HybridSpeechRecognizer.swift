//
//  HybridSpeechRecognizer.swift
//  NitroSystem
//
//  Speech to text with SFSpeechRecognizer and AVAudioEngine, as in Apple's
//  "Recognizing speech in live audio" sample. Partial transcripts go to
//  JavaScript as they come, then one final transcript or one error ends the
//  session. Callbacks always run on the main thread.
//

internal import AVFoundation
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import Speech

final class HybridSpeechRecognizer: HybridSpeechRecognizerSpec {
  private let engine = AVAudioEngine()
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  /// Bumped for each session, so a late callback from an older one is dropped.
  private var session = 0
  private var isEnded = true

  override init() throws {
    try super.init()
  }

  var isAvailable: Bool {
    return SFSpeechRecognizer()?.isAvailable ?? false
  }

  func requestPermission() throws -> any Promise<Permission> {
    let promise: any Promise<Permission> = .pending()
    SFSpeechRecognizer.requestAuthorization { status in
      let speech: Permission
      switch status {
      case .authorized: speech = .granted
      case .denied: speech = .denied
      case .restricted: speech = .restricted
      default: speech = .undetermined
      }
      guard speech == .granted else {
        promise.resolve(result: speech)
        return
      }
      AVAudioSession.sharedInstance().requestRecordPermission { granted in
        promise.resolve(result: granted ? .granted : .denied)
      }
    }
    return promise
  }

  func start(
    options: SpeechOptions,
    onResult: any Callback<(SpeechResult), Void>,
    onError: any Callback<(String), Void>
  ) throws {
    stopEverything()
    session += 1
    let current = session
    isEnded = false

    let locale = options.locale.map { Locale(identifier: $0) } ?? Locale.current
    guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else {
      throw RuntimeError("Speech recognition is not available for \(locale.identifier).")
    }
    if options.onDevice && recognizer.supportsOnDeviceRecognition == false {
      throw RuntimeError("This phone cannot recognise \(locale.identifier) without the network.")
    }

    let audio = AVAudioSession.sharedInstance()
    try audio.setCategory(.record, mode: .measurement, options: .duckOthers)
    try audio.setActive(true, options: .notifyOthersOnDeactivation)

    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.requiresOnDeviceRecognition = options.onDevice
    self.request = request

    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    // With no working microphone (often the simulator) the format is 0 Hz or
    // 0 channels, and installTap raises an Objective-C exception that Swift
    // cannot catch. Fail with an error JavaScript can show instead.
    guard format.sampleRate > 0, format.channelCount > 0 else {
      self.request = nil
      try? audio.setActive(false, options: .notifyOthersOnDeactivation)
      throw RuntimeError("No microphone input is available. On the simulator, check the Mac's microphone access, or try on a phone.")
    }
    // A tap left from an earlier session also raises an exception.
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      request.append(buffer)
    }
    engine.prepare()
    try engine.start()

    // The result handler runs on a background queue.
    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      DispatchQueue.main.async {
        guard let self, self.session == current, self.isEnded == false else { return }
        if let result {
          let isFinal = result.isFinal
          let text = result.bestTranscription.formattedString
          if isFinal { self.end() }
          callOnMain { try onResult.callSync(SpeechResult(text: text, isFinal: isFinal)) }
          if isFinal { return }
        }
        if let error {
          self.end()
          callOnMain { try onError.callSync(error.localizedDescription) }
        }
      }
    }
  }

  func stop() throws {
    // Stop hearing; the recogniser still sends the final transcript for what it heard.
    guard isEnded == false else { return }
    stopAudio()
    request?.endAudio()
  }

  func cancel() throws {
    stopEverything()
  }

  func dispose() {
    stopEverything()
  }

  private func end() {
    isEnded = true
    stopAudio()
    request = nil
    task = nil
  }

  private func stopEverything() {
    session += 1
    task?.cancel()
    end()
  }

  private func stopAudio() {
    if engine.isRunning {
      engine.stop()
    }
    engine.inputNode.removeTap(onBus: 0)
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
