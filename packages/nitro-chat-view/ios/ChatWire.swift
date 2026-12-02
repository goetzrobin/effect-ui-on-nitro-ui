//
//  ChatWire.swift
//  NitroChatView
//
//  The messages JavaScript sends, decoded from the JSON of src/wire.ts.
//  Keys are short because a streamed reply sends its tail on every piece.
//  test/sources.test.ts checks that every key in src/wire.ts is read here.
//

internal import Foundation

struct WireRun: Decodable, Equatable {
  let t: String
  let b: Int?
  let i: Int?
  let c: Int?
  let h: String?

  var isBold: Bool { b == 1 }
  var isItalic: Bool { i == 1 }
  var isCode: Bool { c == 1 }
}

indirect enum WireBlock: Decodable, Equatable {
  case paragraph([WireRun])
  case heading(level: Int, runs: [WireRun])
  case list(ordered: Bool, start: Int, items: [[WireBlock]])
  case code(lang: String, code: String)
  case quote([WireBlock])
  case rule
  /// A kind this build does not know. Drawn as nothing, so a newer JavaScript does not crash an older app.
  case unknown

  private enum Keys: String, CodingKey {
    case k, runs, level, ordered, start, items, lang, code, blocks
  }

  init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: Keys.self)
    let kind = try container.decode(String.self, forKey: .k)
    switch kind {
    case "p":
      self = .paragraph(try container.decodeIfPresent([WireRun].self, forKey: .runs) ?? [])
    case "h":
      self = .heading(
        level: try container.decodeIfPresent(Int.self, forKey: .level) ?? 1,
        runs: try container.decodeIfPresent([WireRun].self, forKey: .runs) ?? [])
    case "list":
      self = .list(
        ordered: try container.decodeIfPresent(Bool.self, forKey: .ordered) ?? false,
        start: try container.decodeIfPresent(Int.self, forKey: .start) ?? 1,
        items: try container.decodeIfPresent([[WireBlock]].self, forKey: .items) ?? [])
    case "code":
      self = .code(
        lang: try container.decodeIfPresent(String.self, forKey: .lang) ?? "",
        code: try container.decodeIfPresent(String.self, forKey: .code) ?? "")
    case "quote":
      self = .quote(try container.decodeIfPresent([WireBlock].self, forKey: .blocks) ?? [])
    case "rule":
      self = .rule
    default:
      self = .unknown
    }
  }
}

/// A picked image or file. Encoded too: the composer sends picked photos to JavaScript in this shape.
struct WireAttachment: Codable, Equatable {
  let id: String
  /// `image` or `file`.
  let kind: String
  let name: String
  /// Bytes.
  let size: Double
  /// A file:// URL to a copy the app may read.
  let uri: String
  /// An image's size in pixels, when known.
  let w: Double?
  let h: Double?

  var isImage: Bool { kind == "image" }
  var fileURL: URL? {
    guard let url = URL(string: uri), url.isFileURL else { return nil }
    return url
  }
}

struct WireMessage: Decodable, Equatable {
  let id: String
  let role: String
  let status: String
  let note: String
  var blocks: [WireBlock]
  /// Attachments; left out when none.
  let att: [WireAttachment]?
  /// Feedback on a reply: `good`, `bad`, or left out.
  let fb: String?

  var isUser: Bool { role == "user" }
  var isWaiting: Bool { status == "waiting" }
  var isStreaming: Bool { status == "streaming" }
  var isDone: Bool { status == "done" }
  var attachments: [WireAttachment] { att ?? [] }
  var feedback: String { fb ?? "" }
}

struct WireTail: Decodable {
  let keep: Int
  let blocks: [WireBlock]
}

enum ChatWire {
  private static let decoder = JSONDecoder()

  static func messages(_ json: String) -> [WireMessage]? {
    decode([WireMessage].self, json)
  }

  static func message(_ json: String) -> WireMessage? {
    decode(WireMessage.self, json)
  }

  static func tail(_ json: String) -> WireTail? {
    decode(WireTail.self, json)
  }

  static func attachments(_ json: String) -> [WireAttachment]? {
    decode([WireAttachment].self, json)
  }

  /// Picked attachments as JSON, for the `attachmentsPicked` event's text.
  static func json(_ attachments: [WireAttachment]) -> String {
    guard let data = try? JSONEncoder().encode(attachments), let text = String(data: data, encoding: .utf8) else { return "[]" }
    return text
  }

  private static func decode<T: Decodable>(_ type: T.Type, _ json: String) -> T? {
    do {
      return try decoder.decode(type, from: Data(json.utf8))
    } catch {
      NSLog("NitroChatView: could not read %@: %@", String(describing: type), String(describing: error))
      return nil
    }
  }

  /// Keeps the first `keep` blocks and puts the tail's blocks after them, as `applyOps` in src/wire.ts does.
  static func apply(_ tail: WireTail, to message: WireMessage) -> WireMessage {
    var out = message
    let kept = max(0, min(tail.keep, message.blocks.count))
    out.blocks = Array(message.blocks.prefix(kept)) + tail.blocks
    return out
  }
}
