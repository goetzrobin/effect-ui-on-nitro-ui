//
//  ChatMarkdown.swift
//  NitroChatView
//
//  Turns a message's blocks into what a cell draws: runs of text as one
//  NSAttributedString each, and code blocks and rules as their own pieces.
//  Paragraphs, headings, lists and quotes next to each other share one
//  attributed string, so a reply is a few text views, not one per block.
//

internal import UIKit

/// The attribute that marks a link. Its value is the address. Reply text also carries UIKit's
/// `.link`, so its selectable text view opens links with a tap (ChatTextView).
let chatLinkAttribute = NSAttributedString.Key("NitroChatLink")

enum ChatPiece: Equatable {
  case text(NSAttributedString)
  case code(lang: String, code: String)
  case rule
}

struct ChatTextStyle {
  var color: UIColor
  var linkColor: UIColor
  var bodySize: CGFloat = 16
  var lineSpacing: CGFloat = 3
  var paragraphSpacing: CGFloat = 10
  /// Links get UIKit's `.link` attribute (reply text views); user bubbles are labels and show links as typed.
  var tappableLinks = false
}

enum ChatMarkdown {
  static func pieces(_ blocks: [WireBlock], style: ChatTextStyle) -> [ChatPiece] {
    var builder = Builder(style: style)
    for block in blocks {
      builder.add(block, depth: 0, quote: 0)
    }
    builder.flush()
    return builder.pieces
  }

  /// The message as plain text, for Copy.
  static func plainText(_ blocks: [WireBlock]) -> String {
    var lines: [String] = []
    func add(_ block: WireBlock, prefix: String) {
      switch block {
      case .paragraph(let runs), .heading(_, let runs):
        lines.append(prefix + runs.map(\.t).joined())
      case .list(let ordered, let start, let items):
        for (index, item) in items.enumerated() {
          let marker = ordered ? "\(start + index). " : "• "
          for (at, inner) in item.enumerated() {
            add(inner, prefix: prefix + (at == 0 ? marker : "   "))
          }
        }
      case .code(_, let code):
        lines.append(code)
      case .quote(let inner):
        inner.forEach { add($0, prefix: prefix + "> ") }
      case .rule:
        lines.append("---")
      case .unknown:
        break
      }
    }
    blocks.forEach { add($0, prefix: "") }
    return lines.joined(separator: "\n")
  }

  private struct Builder {
    let style: ChatTextStyle
    var pieces: [ChatPiece] = []
    var text = NSMutableAttributedString()

    init(style: ChatTextStyle) {
      self.style = style
    }

    mutating func flush() {
      guard text.length > 0 else { return }
      pieces.append(.text(text))
      text = NSMutableAttributedString()
    }

    /// Starts a new paragraph in the current text: a line break after the one before.
    mutating func newParagraph() {
      if text.length > 0 {
        text.append(NSAttributedString(string: "\n"))
      }
    }

    mutating func add(_ block: WireBlock, depth: Int, quote: Int, marker: String? = nil) {
      switch block {
      case .paragraph(let runs):
        newParagraph()
        appendRuns(runs, size: style.bodySize, weight: .regular, depth: depth, quote: quote, marker: marker)
      case .heading(let level, let runs):
        newParagraph()
        let size: CGFloat = level <= 1 ? 22 : level == 2 ? 19 : 17
        appendRuns(runs, size: size, weight: .semibold, depth: depth, quote: quote, marker: marker)
      case .list(let ordered, let start, let items):
        for (index, item) in items.enumerated() {
          let mark = ordered ? "\(start + index)." : "•"
          if item.isEmpty {
            newParagraph()
            appendRuns([], size: style.bodySize, weight: .regular, depth: depth + 1, quote: quote, marker: mark)
          }
          for (at, inner) in item.enumerated() {
            add(inner, depth: depth + 1, quote: quote, marker: at == 0 ? mark : nil)
          }
        }
      case .code(let lang, let code):
        flush()
        pieces.append(.code(lang: lang, code: code))
      case .quote(let inner):
        for each in inner {
          add(each, depth: depth, quote: quote + 1, marker: marker)
        }
      case .rule:
        flush()
        pieces.append(.rule)
      case .unknown:
        break
      }
    }

    mutating func appendRuns(_ runs: [WireRun], size: CGFloat, weight: UIFont.Weight, depth: Int, quote: Int, marker: String?) {
      let indent = CGFloat(depth) * 18 + CGFloat(quote) * 14
      let paragraph = NSMutableParagraphStyle()
      paragraph.lineSpacing = style.lineSpacing
      paragraph.paragraphSpacing = depth > 0 ? 4 : style.paragraphSpacing
      paragraph.firstLineHeadIndent = indent
      paragraph.headIndent = indent
      let color = quote > 0 ? style.color.withAlphaComponent(0.7) : style.color
      let base: [NSAttributedString.Key: Any] = [
        .font: ChatFonts.font(size: size, weight: weight, italic: false),
        .foregroundColor: color,
        .paragraphStyle: paragraph,
      ]
      let start = text.length
      if let marker {
        // The marker hangs left of the item's text.
        paragraph.firstLineHeadIndent = max(0, indent - 18)
        paragraph.tabStops = [NSTextTab(textAlignment: .left, location: indent)]
        paragraph.defaultTabInterval = 18
        text.append(NSAttributedString(string: marker + "\t", attributes: base))
      }
      for run in runs {
        var attributes = base
        let isBold = run.isBold || weight != .regular
        if run.isCode {
          attributes[.font] = UIFont.monospacedSystemFont(ofSize: size - 1, weight: isBold ? .semibold : .regular)
          attributes[.backgroundColor] = UIColor.tertiarySystemFill
        } else {
          attributes[.font] = ChatFonts.font(size: size, weight: isBold ? .semibold : .regular, italic: run.isItalic)
        }
        if let href = run.h {
          attributes[.foregroundColor] = style.linkColor
          attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue
          // An empty address is still streaming in: drawn as a link, not yet tappable.
          if href.isEmpty == false {
            attributes[chatLinkAttribute] = href
            if style.tappableLinks, let url = URL(string: href) {
              attributes[.link] = url
            }
          }
        }
        text.append(NSAttributedString(string: run.t, attributes: attributes))
      }
      if text.length == start {
        // An empty paragraph still takes a line, so the caret of a streaming reply does not jump.
        text.append(NSAttributedString(string: "\u{200B}", attributes: base))
      }
    }
  }
}

enum ChatFonts {
  /// The system font with real italics: the italic trait on the descriptor, not a slant.
  static func font(size: CGFloat, weight: UIFont.Weight, italic: Bool) -> UIFont {
    let font = UIFont.systemFont(ofSize: size, weight: weight)
    guard italic, let descriptor = font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.traitItalic)) else {
      return font
    }
    return UIFont(descriptor: descriptor, size: size)
  }
}
