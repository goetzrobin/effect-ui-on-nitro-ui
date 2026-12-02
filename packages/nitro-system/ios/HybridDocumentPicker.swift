//
//  HybridDocumentPicker.swift
//  NitroSystem
//
//  UIDocumentPickerViewController for PDFs, images and text. The picked
//  file is opened in place (asCopy), copied into the app's temporary
//  folder, and described: name, size, MIME type and a file:// URL.
//

internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit
internal import UniformTypeIdentifiers

final class DocumentPickerDelegate: NSObject, UIDocumentPickerDelegate {
  let finish: ([URL]) -> Void

  init(finish: @escaping ([URL]) -> Void) {
    self.finish = finish
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(urls)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish([])
  }
}

final class HybridDocumentPicker: HybridDocumentPickerSpec {
  /// The picker holds its delegate weakly; this keeps the open one alive.
  private var delegate: DocumentPickerDelegate?

  override init() throws {
    try super.init()
  }

  func pick(kinds: [DocumentKind]) throws -> any Promise<[PickedDocument]> {
    guard delegate == nil else {
      throw RuntimeError("A document picker is already open.")
    }
    guard let presenter = Presenting.topViewController() else {
      throw RuntimeError("There is no window to present the document picker from.")
    }
    let promise: any Promise<[PickedDocument]> = .pending()
    let types = Self.contentTypes(kinds)
    // asCopy: the system copies the file into our sandbox, so no security-scoped access is needed.
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
    picker.allowsMultipleSelection = false
    let delegate = DocumentPickerDelegate { [weak self] urls in
      self?.delegate = nil
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          promise.resolve(result: try urls.map(Self.describe))
        } catch {
          promise.reject(error: error)
        }
      }
    }
    self.delegate = delegate
    picker.delegate = delegate
    presenter.present(picker, animated: true)
    return promise
  }

  func readBase64(uri: String) throws -> any Promise<String> {
    let url = try Self.fileURL(uri)
    return .parallel(.global(qos: .userInitiated)) {
      try Data(contentsOf: url).base64EncodedString()
    }
  }

  func readBytes(uri: String) throws -> any Promise<ArrayBuffer> {
    let url = try Self.fileURL(uri)
    return .parallel(.global(qos: .userInitiated)) {
      try ArrayBuffer.copy(data: try Data(contentsOf: url))
    }
  }

  private static func contentTypes(_ kinds: [DocumentKind]) -> [UTType] {
    let all: [DocumentKind] = kinds.isEmpty ? [.pdf, .image, .text] : kinds
    return all.map { kind in
      switch kind {
      case .pdf: return .pdf
      case .image: return .image
      case .text: return .text
      }
    }
  }

  /// Moves the system's copy to a folder of our own, so a later pick cannot replace it, and describes it.
  private static func describe(_ picked: URL) throws -> PickedDocument {
    let folder = FileManager.default.temporaryDirectory
      .appendingPathComponent("picked", isDirectory: true)
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = folder.appendingPathComponent(picked.lastPathComponent)
    try FileManager.default.copyItem(at: picked, to: url)
    let values = try url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])
    let type = values.contentType?.preferredMIMEType ?? "application/octet-stream"
    return PickedDocument(
      name: url.lastPathComponent,
      size: Double(values.fileSize ?? 0),
      type: type,
      uri: url.absoluteString
    )
  }

  private static func fileURL(_ uri: String) throws -> URL {
    guard let url = URL(string: uri), url.isFileURL else {
      throw RuntimeError("Not a file URL: \(uri)")
    }
    return url
  }
}
