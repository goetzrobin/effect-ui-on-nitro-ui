//
//  ChatAttachments.swift
//  NitroChatView
//
//  Images and files in the chat:
//
//  - ChatAttachmentPicker: the photo library (PHPickerViewController, several
//    images) and the camera (UIImagePickerController, only where there is
//    one: the simulator has none). Each picked image is copied into the
//    app's temporary folder, so its file URL stays readable, and described
//    as a WireAttachment. Files are picked by JavaScript through
//    nitro-system's document picker (attachPressed with action "files").
//  - MessageAttachmentsView: a message's images as rounded thumbnails and
//    its files as cards with an icon, name and size. A tap previews them.
//  - ComposerAttachmentsView: what waits in the composer, as small
//    thumbnails and chips, each with a remove button.
//  - ChatPreview: QLPreviewController over the files, images included.
//
//  Thumbnails are read with ImageIO on a background queue at the size they
//  are drawn, never the full image, and set on the main thread only if the
//  view still shows the same file.
//

internal import ImageIO
internal import PhotosUI
internal import QuickLook
internal import UIKit
internal import UniformTypeIdentifiers

// MARK: Files

enum ChatFiles {
  /// Where picked images are kept: the app's temporary folder.
  static func folder() -> URL? {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("NitroChatAttachments", isDirectory: true)
    do {
      try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
      return url
    } catch {
      NSLog("NitroChatView: could not make the attachments folder: %@", String(describing: error))
      return nil
    }
  }

  /// Copies a file the system hands over for a moment (the photo picker deletes it afterwards).
  static func keep(_ source: URL, name: String) -> WireAttachment? {
    guard let folder = folder() else { return nil }
    let id = UUID().uuidString
    let ext = source.pathExtension.isEmpty ? "jpg" : source.pathExtension
    let target = folder.appendingPathComponent("\(id).\(ext)")
    do {
      try FileManager.default.copyItem(at: source, to: target)
    } catch {
      NSLog("NitroChatView: could not keep a picked photo: %@", String(describing: error))
      return nil
    }
    return describeImage(target, id: id, name: name)
  }

  static func write(_ data: Data, ext: String, name: String) -> WireAttachment? {
    guard let folder = folder() else { return nil }
    let id = UUID().uuidString
    let target = folder.appendingPathComponent("\(id).\(ext)")
    do {
      try data.write(to: target, options: .atomic)
    } catch {
      NSLog("NitroChatView: could not write a photo: %@", String(describing: error))
      return nil
    }
    return describeImage(target, id: id, name: name)
  }

  /// Name, bytes and pixel size, read from the file's header (no decoding). Turned images swap width and height.
  static func describeImage(_ url: URL, id: String, name: String) -> WireAttachment {
    let bytes = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    var width: Double?
    var height: Double?
    if let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let w = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
      let h = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue
    {
      let orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
      // EXIF orientations 5 to 8 are turned a quarter: the picture is as wide as the pixels are tall.
      let turned = orientation >= 5 && orientation <= 8
      width = turned ? h : w
      height = turned ? w : h
    }
    return WireAttachment(id: id, kind: "image", name: name, size: Double(bytes), uri: url.absoluteString, w: width, h: height)
  }

  static func sizeText(_ bytes: Double) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(max(0, bytes)), countStyle: .file)
  }

  /// The SF Symbol for a file, by its extension. Quiet and generic.
  static func symbol(for name: String) -> String {
    switch (name as NSString).pathExtension.lowercased() {
    case "pdf": return "doc.richtext"
    case "txt", "md", "rtf", "csv": return "doc.text"
    case "jpg", "jpeg", "png", "heic", "gif": return "photo"
    default: return "doc"
    }
  }
}

/// Thumbnails read with ImageIO at the size they are drawn, off the main thread, cached.
enum ChatThumbnails {
  private static let cache = NSCache<NSString, UIImage>()
  private static let queue = DispatchQueue(label: "NitroChatView.thumbnails", qos: .userInitiated, attributes: .concurrent)

  /// Calls `done` on the main thread, with nil when the file cannot be read.
  static func load(_ uri: String, pixels: CGFloat, done: @escaping (UIImage?) -> Void) {
    let key = "\(uri)#\(Int(pixels))" as NSString
    if let image = cache.object(forKey: key) {
      done(image)
      return
    }
    guard let url = URL(string: uri), url.isFileURL else {
      done(nil)
      return
    }
    queue.async {
      var image: UIImage?
      if let source = CGImageSourceCreateWithURL(url as CFURL, nil) {
        let options: [CFString: Any] = [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceThumbnailMaxPixelSize: max(1, pixels),
        ]
        if let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) {
          image = UIImage(cgImage: cg)
        }
      }
      if let image { cache.setObject(image, forKey: key) }
      DispatchQueue.main.async { done(image) }
    }
  }
}

// MARK: Picking photos and the camera

final class ChatAttachmentPicker: NSObject, PHPickerViewControllerDelegate, UIImagePickerControllerDelegate,
  UINavigationControllerDelegate
{
  /// Called on the main thread with what was picked; not called on a cancel.
  var onPicked: (([WireAttachment]) -> Void)?

  /// The simulator, and some iPads in some setups, have no camera: Camera is then not offered.
  static var canUseCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

  /// No photo library permission is needed: the picker runs out of process and hands over copies.
  func pickPhotos(from presenter: UIViewController) {
    var configuration = PHPickerConfiguration()
    configuration.filter = .images
    configuration.selectionLimit = 10
    configuration.preferredAssetRepresentationMode = .current
    let picker = PHPickerViewController(configuration: configuration)
    picker.delegate = self
    presenter.present(picker, animated: true)
  }

  func takePhoto(from presenter: UIViewController) {
    guard Self.canUseCamera else { return }
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.delegate = self
    presenter.present(picker, animated: true)
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard results.isEmpty == false else { return }
    let group = DispatchGroup()
    let lock = NSLock()
    var picked: [(Int, WireAttachment)] = []
    for (index, result) in results.enumerated() {
      let provider = result.itemProvider
      guard provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) else { continue }
      let suggested = provider.suggestedName
      group.enter()
      provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, error in
        defer { group.leave() }
        guard let url else {
          NSLog("NitroChatView: a picked photo could not be read: %@", String(describing: error))
          return
        }
        // The file is deleted when this returns: copy it now, on this background thread.
        let base = suggested ?? "Photo \(index + 1)"
        let name = (base as NSString).pathExtension.isEmpty && url.pathExtension.isEmpty == false ? "\(base).\(url.pathExtension)" : base
        guard let kept = ChatFiles.keep(url, name: name) else { return }
        lock.lock()
        picked.append((index, kept))
        lock.unlock()
      }
    }
    group.notify(queue: .main) { [weak self] in
      let ordered = picked.sorted { $0.0 < $1.0 }.map(\.1)
      guard ordered.isEmpty == false else { return }
      self?.onPicked?(ordered)
    }
  }

  func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
    picker.dismiss(animated: true)
    guard let image = info[.originalImage] as? UIImage else { return }
    let stamp = Self.stamp.string(from: Date())
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      // jpegData keeps the photo's orientation in its EXIF header.
      guard let data = image.jpegData(compressionQuality: 0.85),
        let attachment = ChatFiles.write(data, ext: "jpg", name: "Photo \(stamp).jpg")
      else { return }
      DispatchQueue.main.async { self?.onPicked?([attachment]) }
    }
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    picker.dismiss(animated: true)
  }

  private static let stamp: DateFormatter = {
    let formatter = DateFormatter()
    formatter.dateFormat = "yyyy-MM-dd HH.mm.ss"
    return formatter
  }()
}

// MARK: Preview

/// Quick Look over a message's attachments, opened at the one tapped. Files that are gone are left out.
final class ChatPreview: NSObject, QLPreviewControllerDataSource {
  private var urls: [URL] = []

  func show(_ tapped: WireAttachment, among all: [WireAttachment], from presenter: UIViewController) {
    let present = all.compactMap(\.fileURL).filter { FileManager.default.fileExists(atPath: $0.path) }
    guard let url = tapped.fileURL, let index = present.firstIndex(of: url) else { return }
    urls = present
    let controller = QLPreviewController()
    controller.dataSource = self
    controller.currentPreviewItemIndex = index
    presenter.present(controller, animated: true)
  }

  func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
    urls.count
  }

  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
    // Quick Look asks only for indexes below the count; clamp anyway.
    let at = min(max(0, index), max(0, urls.count - 1))
    return (urls.isEmpty ? URL(fileURLWithPath: "/") : urls[at]) as NSURL
  }
}

// MARK: In a message

/// A message's attachments: images as rounded thumbnails, three to a row; files as cards.
/// Every size is fixed by constraints, so the cell's height does not wait for an image to load.
final class MessageAttachmentsView: UIView {
  var onOpen: ((WireAttachment, [WireAttachment]) -> Void)?

  private let stack = UIStackView()
  private var shown: [WireAttachment] = []
  private var trailing = false
  static let thumbSide: CGFloat = 96
  static let singleWidth: CGFloat = 220
  static let cardWidth: CGFloat = 240

  init() {
    super.init(frame: .zero)
    stack.axis = .vertical
    stack.spacing = 6
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: topAnchor),
      stack.bottomAnchor.constraint(equalTo: bottomAnchor),
      stack.leadingAnchor.constraint(equalTo: leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  /// Builds the views again only when the attachments or the side changed, so streaming does not redraw them.
  func set(_ attachments: [WireAttachment], trailing: Bool) {
    guard attachments != shown || trailing != self.trailing else { return }
    shown = attachments
    self.trailing = trailing
    stack.alignment = trailing ? .trailing : .leading
    for view in stack.arrangedSubviews {
      stack.removeArrangedSubview(view)
      view.removeFromSuperview()
    }
    let images = attachments.filter(\.isImage)
    let files = attachments.filter { $0.isImage == false }
    if images.count == 1, let image = images.first {
      stack.addArrangedSubview(thumbnail(image, size: Self.singleSize(image)))
    } else {
      var index = 0
      while index < images.count {
        let row = UIStackView()
        row.axis = .horizontal
        row.spacing = 6
        for image in images[index..<min(images.count, index + 3)] {
          row.addArrangedSubview(thumbnail(image, size: CGSize(width: Self.thumbSide, height: Self.thumbSide)))
        }
        stack.addArrangedSubview(row)
        index += 3
      }
    }
    for file in files {
      stack.addArrangedSubview(card(file))
    }
  }

  /// One image alone: up to 220 points wide, its own shape, between 100 and 260 points tall.
  static func singleSize(_ image: WireAttachment) -> CGSize {
    guard let w = image.w, let h = image.h, w > 0, h > 0 else { return CGSize(width: 160, height: 160) }
    let height = min(260, max(100, singleWidth * CGFloat(h / w)))
    return CGSize(width: singleWidth, height: height)
  }

  private func thumbnail(_ attachment: WireAttachment, size: CGSize) -> UIView {
    let button = AttachmentButton(attachment: attachment)
    button.backgroundColor = .secondarySystemBackground
    button.layer.cornerRadius = 12
    button.layer.cornerCurve = .continuous
    button.clipsToBounds = true
    button.accessibilityLabel = attachment.name
    button.translatesAutoresizingMaskIntoConstraints = false
    let imageView = UIImageView()
    imageView.contentMode = .scaleAspectFill
    imageView.clipsToBounds = true
    imageView.isUserInteractionEnabled = false
    imageView.translatesAutoresizingMaskIntoConstraints = false
    button.addSubview(imageView)
    NSLayoutConstraint.activate([
      button.widthAnchor.constraint(equalToConstant: size.width),
      button.heightAnchor.constraint(equalToConstant: size.height),
      imageView.topAnchor.constraint(equalTo: button.topAnchor),
      imageView.bottomAnchor.constraint(equalTo: button.bottomAnchor),
      imageView.leadingAnchor.constraint(equalTo: button.leadingAnchor),
      imageView.trailingAnchor.constraint(equalTo: button.trailingAnchor),
    ])
    let uri = attachment.uri
    let pixels = max(size.width, size.height) * max(2, traitCollection.displayScale)
    ChatThumbnails.load(uri, pixels: pixels) { [weak button, weak imageView] image in
      guard let button, let imageView, button.attachment.uri == uri else { return }
      imageView.image = image
    }
    button.addTarget(self, action: #selector(tapped(_:)), for: .touchUpInside)
    return button
  }

  private func card(_ attachment: WireAttachment) -> UIView {
    let button = AttachmentButton(attachment: attachment)
    button.backgroundColor = .secondarySystemBackground
    button.layer.cornerRadius = 12
    button.layer.cornerCurve = .continuous
    button.accessibilityLabel = "\(attachment.name), \(ChatFiles.sizeText(attachment.size))"
    button.translatesAutoresizingMaskIntoConstraints = false
    let icon = UIImageView(image: UIImage(systemName: ChatFiles.symbol(for: attachment.name)))
    icon.tintColor = .secondaryLabel
    icon.contentMode = .scaleAspectFit
    let name = UILabel()
    name.text = attachment.name
    name.font = UIFont.preferredFont(forTextStyle: .subheadline)
    name.textColor = .label
    name.lineBreakMode = .byTruncatingMiddle
    let size = UILabel()
    size.text = ChatFiles.sizeText(attachment.size)
    size.font = UIFont.preferredFont(forTextStyle: .caption1)
    size.textColor = .secondaryLabel
    let labels = UIStackView(arrangedSubviews: [name, size])
    labels.axis = .vertical
    labels.spacing = 1
    for view in [icon, labels] as [UIView] {
      view.translatesAutoresizingMaskIntoConstraints = false
      view.isUserInteractionEnabled = false
      button.addSubview(view)
    }
    NSLayoutConstraint.activate([
      button.widthAnchor.constraint(equalToConstant: Self.cardWidth),
      button.heightAnchor.constraint(equalToConstant: 56),
      icon.leadingAnchor.constraint(equalTo: button.leadingAnchor, constant: 12),
      icon.centerYAnchor.constraint(equalTo: button.centerYAnchor),
      icon.widthAnchor.constraint(equalToConstant: 24),
      icon.heightAnchor.constraint(equalToConstant: 24),
      labels.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 10),
      labels.trailingAnchor.constraint(lessThanOrEqualTo: button.trailingAnchor, constant: -12),
      labels.centerYAnchor.constraint(equalTo: button.centerYAnchor),
    ])
    button.addTarget(self, action: #selector(tapped(_:)), for: .touchUpInside)
    return button
  }

  @objc private func tapped(_ sender: AttachmentButton) {
    onOpen?(sender.attachment, shown)
  }
}

/// A button that knows which attachment it shows.
final class AttachmentButton: UIButton {
  let attachment: WireAttachment
  /// Touches this far outside the button still hit it (a small remove button), within its superview.
  var hitOutset: CGFloat = 0

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    bounds.insetBy(dx: -hitOutset, dy: -hitOutset).contains(point)
  }

  init(attachment: WireAttachment) {
    self.attachment = attachment
    super.init(frame: .zero)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }
}

// MARK: In the composer

/// What waits in the composer: images as small thumbnails, files as chips, each with a remove button.
/// A row that scrolls sideways when there are many.
final class ComposerAttachmentsView: UIView {
  var onRemove: ((String) -> Void)?

  private let scroll = UIScrollView()
  private let stack = UIStackView()
  private var shown: [WireAttachment] = []
  static let height: CGFloat = 64

  init() {
    super.init(frame: .zero)
    scroll.showsHorizontalScrollIndicator = false
    scroll.alwaysBounceHorizontal = false
    scroll.translatesAutoresizingMaskIntoConstraints = false
    stack.axis = .horizontal
    stack.spacing = 8
    stack.alignment = .center
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(scroll)
    scroll.addSubview(stack)
    let content = scroll.contentLayoutGuide
    NSLayoutConstraint.activate([
      heightAnchor.constraint(equalToConstant: Self.height),
      scroll.topAnchor.constraint(equalTo: topAnchor),
      scroll.bottomAnchor.constraint(equalTo: bottomAnchor),
      scroll.leadingAnchor.constraint(equalTo: leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: trailingAnchor),
      stack.topAnchor.constraint(equalTo: content.topAnchor),
      stack.bottomAnchor.constraint(equalTo: content.bottomAnchor),
      stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 8),
      stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -8),
      stack.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  var isEmpty: Bool { shown.isEmpty }

  func set(_ attachments: [WireAttachment]) {
    guard attachments != shown else { return }
    shown = attachments
    for view in stack.arrangedSubviews {
      stack.removeArrangedSubview(view)
      view.removeFromSuperview()
    }
    for attachment in attachments {
      stack.addArrangedSubview(chip(attachment))
    }
  }

  private func chip(_ attachment: WireAttachment) -> UIView {
    let holder = UIView()
    holder.translatesAutoresizingMaskIntoConstraints = false
    let face = UIView()
    face.backgroundColor = .secondarySystemBackground
    face.layer.cornerRadius = 10
    face.layer.cornerCurve = .continuous
    face.clipsToBounds = true
    face.translatesAutoresizingMaskIntoConstraints = false
    holder.addSubview(face)
    var constraints = [
      holder.heightAnchor.constraint(equalToConstant: 56),
      face.leadingAnchor.constraint(equalTo: holder.leadingAnchor),
      face.bottomAnchor.constraint(equalTo: holder.bottomAnchor),
      face.topAnchor.constraint(equalTo: holder.topAnchor, constant: 6),
      face.trailingAnchor.constraint(equalTo: holder.trailingAnchor, constant: -6),
    ]
    if attachment.isImage {
      let imageView = UIImageView()
      imageView.contentMode = .scaleAspectFill
      imageView.clipsToBounds = true
      imageView.translatesAutoresizingMaskIntoConstraints = false
      face.addSubview(imageView)
      constraints += [
        holder.widthAnchor.constraint(equalToConstant: 56),
        imageView.topAnchor.constraint(equalTo: face.topAnchor),
        imageView.bottomAnchor.constraint(equalTo: face.bottomAnchor),
        imageView.leadingAnchor.constraint(equalTo: face.leadingAnchor),
        imageView.trailingAnchor.constraint(equalTo: face.trailingAnchor),
      ]
      let uri = attachment.uri
      ChatThumbnails.load(uri, pixels: 150) { [weak imageView] image in
        imageView?.image = image
      }
      holder.accessibilityLabel = attachment.name
    } else {
      let icon = UIImageView(image: UIImage(systemName: ChatFiles.symbol(for: attachment.name)))
      icon.tintColor = .secondaryLabel
      icon.contentMode = .scaleAspectFit
      let name = UILabel()
      name.text = attachment.name
      name.font = UIFont.preferredFont(forTextStyle: .footnote)
      name.lineBreakMode = .byTruncatingMiddle
      let size = UILabel()
      size.text = ChatFiles.sizeText(attachment.size)
      size.font = UIFont.preferredFont(forTextStyle: .caption2)
      size.textColor = .secondaryLabel
      let labels = UIStackView(arrangedSubviews: [name, size])
      labels.axis = .vertical
      for view in [icon, labels] as [UIView] {
        view.translatesAutoresizingMaskIntoConstraints = false
        face.addSubview(view)
      }
      constraints += [
        holder.widthAnchor.constraint(equalToConstant: 170),
        icon.leadingAnchor.constraint(equalTo: face.leadingAnchor, constant: 8),
        icon.centerYAnchor.constraint(equalTo: face.centerYAnchor),
        icon.widthAnchor.constraint(equalToConstant: 20),
        icon.heightAnchor.constraint(equalToConstant: 20),
        labels.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 6),
        labels.trailingAnchor.constraint(lessThanOrEqualTo: face.trailingAnchor, constant: -8),
        labels.centerYAnchor.constraint(equalTo: face.centerYAnchor),
      ]
      holder.accessibilityLabel = "\(attachment.name), \(ChatFiles.sizeText(attachment.size))"
    }
    let remove = AttachmentButton(attachment: attachment)
    let config = UIImage.SymbolConfiguration(pointSize: 17, weight: .regular)
    remove.setImage(UIImage(systemName: "xmark.circle.fill", withConfiguration: config), for: .normal)
    remove.tintColor = .secondaryLabel
    remove.backgroundColor = .systemBackground
    remove.layer.cornerRadius = 10
    remove.accessibilityLabel = "Remove \(attachment.name)"
    remove.hitOutset = 10
    remove.translatesAutoresizingMaskIntoConstraints = false
    remove.addTarget(self, action: #selector(removeTapped(_:)), for: .touchUpInside)
    holder.addSubview(remove)
    constraints += [
      remove.topAnchor.constraint(equalTo: holder.topAnchor),
      remove.trailingAnchor.constraint(equalTo: holder.trailingAnchor),
      remove.widthAnchor.constraint(equalToConstant: 20),
      remove.heightAnchor.constraint(equalToConstant: 20),
    ]
    NSLayoutConstraint.activate(constraints)
    return holder
  }

  @objc private func removeTapped(_ sender: AttachmentButton) {
    onRemove?(sender.attachment.id)
  }
}
