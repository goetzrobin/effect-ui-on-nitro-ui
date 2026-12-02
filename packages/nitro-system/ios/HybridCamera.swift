//
//  HybridCamera.swift
//  NitroSystem
//
//  The camera: permission and availability (HybridCamera), and a preview
//  view the host places like any other view (HybridCameraView), with
//  AVCaptureSession, AVCaptureVideoPreviewLayer and AVCapturePhotoOutput.
//  The simulator has no camera: the view then shows a grey box that says so.
//

internal import AVFoundation
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

enum CameraAccess {
  /// Posted on the main thread when the person allows the camera, so a preview already on screen can start.
  static let granted = Notification.Name("NitroSystemCameraAccessGranted")

  static var isAvailable: Bool {
    return AVCaptureDevice.default(for: .video) != nil
  }

  static var permission: Permission {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: return .granted
    case .denied: return .denied
    case .restricted: return .restricted
    default: return .undetermined
    }
  }
}

final class HybridCamera: HybridCameraSpec {
  override init() throws {
    try super.init()
  }

  var isAvailable: Bool {
    return CameraAccess.isAvailable
  }

  func requestPermission() throws -> any Promise<Permission> {
    let promise: any Promise<Permission> = .pending()
    guard CameraAccess.permission == .undetermined else {
      promise.resolve(result: CameraAccess.permission)
      return promise
    }
    AVCaptureDevice.requestAccess(for: .video) { granted in
      if granted {
        DispatchQueue.main.async { NotificationCenter.default.post(name: CameraAccess.granted, object: nil) }
      }
      promise.resolve(result: granted ? .granted : .denied)
    }
    return promise
  }
}

/// A view whose layer is the preview layer, so it always fills the view. Starts and stops the session with the window.
final class CameraPreviewUIView: UIView {
  override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
  var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
  var onWindowChange: ((Bool) -> Void)?
  let placeholder = UILabel()

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = UIColor(white: 0.93, alpha: 1)
    previewLayer.videoGravity = .resizeAspectFill
    placeholder.text = "No camera on this device"
    placeholder.textColor = UIColor(white: 0.42, alpha: 1)
    placeholder.font = .systemFont(ofSize: 15)
    placeholder.textAlignment = .center
    placeholder.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    placeholder.frame = bounds
    placeholder.isHidden = true
    addSubview(placeholder)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    onWindowChange?(window != nil)
  }
}

final class PhotoDelegate: NSObject, AVCapturePhotoCaptureDelegate {
  let finish: (Result<Photo, Error>) -> Void

  init(finish: @escaping (Result<Photo, Error>) -> Void) {
    self.finish = finish
  }

  func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
    if let error {
      finish(.failure(error))
      return
    }
    guard let data = photo.fileDataRepresentation() else {
      finish(.failure(RuntimeError("The camera gave no image data.")))
      return
    }
    do {
      let url = FileManager.default.temporaryDirectory.appendingPathComponent("photo-\(UUID().uuidString).jpg")
      try data.write(to: url)
      let size = UIImage(data: data)?.size ?? .zero
      finish(.success(Photo(uri: url.absoluteString, width: Double(size.width), height: Double(size.height))))
    } catch {
      finish(.failure(error))
    }
  }
}

final class HybridCameraView: HybridCameraViewSpec {
  typealias AllowedChildrenType = any View

  let view = CameraPreviewUIView(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let session = AVCaptureSession()
  private let output = AVCapturePhotoOutput()
  /// Session work runs here, off the main thread, as Apple's AVCam sample does.
  private let queue = DispatchQueue(label: "nitro-system.camera")
  private var photoDelegates: [PhotoDelegate] = []
  private var isConfigured = false
  private var accessObserver: NSObjectProtocol?

  override init() throws {
    try super.init()
    view.previewLayer.session = session
    view.placeholder.isHidden = CameraAccess.isAvailable
    view.onWindowChange = { [weak self] inWindow in
      inWindow ? self?.startSession() : self?.stopSession()
    }
    accessObserver = NotificationCenter.default.addObserver(
      forName: CameraAccess.granted, object: nil, queue: .main
    ) { [weak self] _ in
      guard let self, self.view.window != nil else { return }
      self.startSession()
    }
  }

  var position: CameraPosition = .back {
    didSet {
      guard position != oldValue, isConfigured else { return }
      let position = self.position
      queue.async { [weak self] in self?.useCamera(position) }
    }
  }

  var isAvailable: Bool {
    return CameraAccess.isAvailable
  }

  func takePhoto() throws -> any Promise<Photo> {
    guard CameraAccess.isAvailable else {
      throw RuntimeError("This device has no camera.")
    }
    guard CameraAccess.permission == .granted else {
      throw RuntimeError("The app may not use the camera.")
    }
    let promise: any Promise<Photo> = .pending()
    var delegate: PhotoDelegate!
    delegate = PhotoDelegate { [weak self] result in
      DispatchQueue.main.async {
        self?.photoDelegates.removeAll { $0 === delegate }
      }
      switch result {
      case .success(let photo): promise.resolve(result: photo)
      case .failure(let error): promise.reject(error: error)
      }
    }
    photoDelegates.append(delegate)
    let output = self.output
    queue.async {
      output.capturePhoto(with: AVCapturePhotoSettings(), delegate: delegate)
    }
    return promise
  }

  func dispose() {
    if let accessObserver { NotificationCenter.default.removeObserver(accessObserver) }
    stopSession()
  }

  private func startSession() {
    guard CameraAccess.isAvailable, CameraAccess.permission == .granted else { return }
    let position = self.position
    queue.async { [weak self] in
      guard let self else { return }
      if self.isConfigured == false {
        self.session.beginConfiguration()
        self.session.sessionPreset = .photo
        if self.session.canAddOutput(self.output) { self.session.addOutput(self.output) }
        self.session.commitConfiguration()
        self.isConfigured = true
        self.useCamera(position)
      }
      if self.session.isRunning == false { self.session.startRunning() }
    }
  }

  private func stopSession() {
    queue.async { [weak self] in
      guard let self, self.session.isRunning else { return }
      self.session.stopRunning()
    }
  }

  /// On the session queue: swaps the input for the camera at `position`.
  private func useCamera(_ position: CameraPosition) {
    let wanted: AVCaptureDevice.Position = position == .front ? .front : .back
    guard
      let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: wanted),
      let input = try? AVCaptureDeviceInput(device: device)
    else { return }
    session.beginConfiguration()
    for old in session.inputs { session.removeInput(old) }
    if session.canAddInput(input) { session.addInput(input) }
    session.commitConfiguration()
  }
}
