//
//  ChatMessageCell.swift
//  NitroChatView
//
//  One message. A user message is a dark bubble on the right; a reply is
//  full width with no bubble, as in ChatGPT's and Claude's apps. While a
//  reply waits for its first word the cell shows a shimmering "Thinking".
//
//  Each piece of the message (ChatMarkdown) is one subview of a vertical
//  stack. When the message changes, pieces of the same kind keep their
//  view and only get new text, so a streaming reply does not rebuild its
//  views on every word.
//

internal import UIKit

final class ChatMessageCell: UICollectionViewCell, UIContextMenuInteractionDelegate {
  static let reuseIdentifier = "NitroChatMessageCell"

  /// The person picked an action from the menu: `copy` or `reply`.
  var onAction: ((String, String) -> Void)?
  var onLink: ((String) -> Void)?

  private let bubble = UIView()
  private let stack = UIStackView()
  private let thinking = ThinkingView()
  private let noteLabel = UILabel()
  private var messageId = ""
  private var plainText = ""
  private var isUser = false
  private var userConstraints: [NSLayoutConstraint] = []
  private var replyConstraints: [NSLayoutConstraint] = []

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundConfiguration = UIBackgroundConfiguration.clear()
    contentView.backgroundColor = .clear

    bubble.translatesAutoresizingMaskIntoConstraints = false
    bubble.layer.cornerRadius = 18
    bubble.layer.cornerCurve = .continuous
    contentView.addSubview(bubble)

    stack.axis = .vertical
    stack.alignment = .fill
    stack.spacing = 8
    stack.translatesAutoresizingMaskIntoConstraints = false
    bubble.addSubview(stack)

    noteLabel.font = UIFont.preferredFont(forTextStyle: .footnote)
    noteLabel.textColor = .secondaryLabel
    noteLabel.numberOfLines = 0
    noteLabel.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(noteLabel)

    // Fixed insets, not layout margins: UIKit may change a cell's margins with the readable width.
    let edges = contentView

    let stackInsets = [
      stack.topAnchor.constraint(equalTo: bubble.topAnchor, constant: 10),
      stack.bottomAnchor.constraint(equalTo: bubble.bottomAnchor, constant: -10),
      stack.leadingAnchor.constraint(equalTo: bubble.leadingAnchor, constant: 14),
      stack.trailingAnchor.constraint(equalTo: bubble.trailingAnchor, constant: -14),
    ]
    // The reply has no bubble: its stack is the bubble's whole area.
    let replyInsets = [
      stack.topAnchor.constraint(equalTo: bubble.topAnchor),
      stack.bottomAnchor.constraint(equalTo: bubble.bottomAnchor),
      stack.leadingAnchor.constraint(equalTo: bubble.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: bubble.trailingAnchor),
    ]
    userConstraints = stackInsets + [
      bubble.trailingAnchor.constraint(equalTo: edges.trailingAnchor, constant: -16),
      bubble.leadingAnchor.constraint(greaterThanOrEqualTo: edges.leadingAnchor, constant: 64),
    ]
    replyConstraints = replyInsets + [
      bubble.leadingAnchor.constraint(equalTo: edges.leadingAnchor, constant: 16),
      bubble.trailingAnchor.constraint(equalTo: edges.trailingAnchor, constant: -16),
    ]
    // The note follows the bubble's side.
    NSLayoutConstraint.activate([
      bubble.topAnchor.constraint(equalTo: edges.topAnchor, constant: 6),
      noteLabel.topAnchor.constraint(equalTo: bubble.bottomAnchor, constant: 4),
      noteLabel.leadingAnchor.constraint(equalTo: edges.leadingAnchor, constant: 16),
      noteLabel.trailingAnchor.constraint(equalTo: edges.trailingAnchor, constant: -16),
      noteLabel.bottomAnchor.constraint(equalTo: edges.bottomAnchor, constant: -6),
    ])
    NSLayoutConstraint.activate(replyConstraints)

    bubble.addInteraction(UIContextMenuInteraction(delegate: self))
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  override func prepareForReuse() {
    super.prepareForReuse()
    thinking.stop()
  }

  func configure(_ message: WireMessage) {
    messageId = message.id
    plainText = ChatMarkdown.plainText(message.blocks)
    setRole(user: message.isUser)
    bubble.backgroundColor = message.isUser ? UIColor.label : UIColor.clear
    let textColor: UIColor = message.isUser ? .systemBackground : .label
    let style = ChatTextStyle(color: textColor, linkColor: message.isUser ? .systemBackground : .link)

    if message.isWaiting {
      show([], style: style, waiting: true)
    } else {
      show(ChatMarkdown.pieces(message.blocks, style: style), style: style, waiting: false)
    }
    noteLabel.text = message.note
    noteLabel.isHidden = message.note.isEmpty
    noteLabel.textAlignment = message.isUser ? .right : .left
  }

  private func setRole(user: Bool) {
    guard user != isUser else { return }
    isUser = user
    if user {
      NSLayoutConstraint.deactivate(replyConstraints)
      NSLayoutConstraint.activate(userConstraints)
    } else {
      NSLayoutConstraint.deactivate(userConstraints)
      NSLayoutConstraint.activate(replyConstraints)
    }
  }

  /// Puts the pieces in the stack, keeping each view whose kind matches the piece at its place.
  private func show(_ pieces: [ChatPiece], style: ChatTextStyle, waiting: Bool) {
    var views: [UIView] = []
    if waiting {
      views.append(thinking)
    }
    let existing = stack.arrangedSubviews
    for (index, piece) in pieces.enumerated() {
      let reuse = index < existing.count ? existing[index] : nil
      switch piece {
      case .text(let text):
        if isUser {
          let label = (reuse as? UILabel) ?? Self.makeLabel()
          if label.attributedText != text { label.attributedText = text }
          views.append(label)
        } else {
          let textView = (reuse as? ChatTextView) ?? makeTextView()
          textView.showText(text)
          views.append(textView)
        }
      case .code(let lang, let code):
        let box = (reuse as? CodeBlockView) ?? CodeBlockView()
        box.set(lang: lang, code: code)
        views.append(box)
      case .rule:
        let rule = (reuse as? RuleView) ?? RuleView()
        views.append(rule)
      }
    }
    // Swap only what changed, so a view that stays keeps its place and layout.
    if views.count == existing.count, zip(views, existing).allSatisfy({ $0 === $1 }) {
      if waiting { thinking.start() }
      return
    }
    for view in existing where views.contains(where: { $0 === view }) == false {
      stack.removeArrangedSubview(view)
      view.removeFromSuperview()
    }
    for (index, view) in views.enumerated() {
      if index < stack.arrangedSubviews.count, stack.arrangedSubviews[index] === view { continue }
      stack.insertArrangedSubview(view, at: min(index, stack.arrangedSubviews.count))
    }
    if waiting { thinking.start() } else { thinking.stop() }
  }

  private static func makeLabel() -> UILabel {
    let label = UILabel()
    label.numberOfLines = 0
    label.setContentCompressionResistancePriority(.required, for: .vertical)
    // The bubble hugs short text; the cell's leading limit makes long text wrap.
    label.setContentHuggingPriority(UILayoutPriority(999), for: .horizontal)
    label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return label
  }

  private func makeTextView() -> ChatTextView {
    let textView = ChatTextView()
    textView.onLink = { [weak self] url in self?.onLink?(url) }
    return textView
  }

  // MARK: The menu

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    let id = messageId
    let text = plainText
    guard id.isEmpty == false else { return nil }
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
      let copy = UIAction(title: "Copy", image: UIImage(systemName: "doc.on.doc")) { _ in
        UIPasteboard.general.string = text
        self?.onAction?(id, "copy")
      }
      let reply = UIAction(title: "Reply", image: UIImage(systemName: "arrowshape.turn.up.left")) { _ in
        self?.onAction?(id, "reply")
      }
      return UIMenu(title: "", children: [copy, reply])
    }
  }
}

/// Text in a reply. Not selectable, so a long press opens the message's menu;
/// a tap on a link finds the link under the finger itself.
final class ChatTextView: UITextView {
  var onLink: ((String) -> Void)?
  /// The view does not keep its text storage alive itself when given its own container.
  private let storage: NSTextStorage

  init() {
    // TextKit 1, built by hand, so the tap can ask the layout manager which
    // character is under it without UIKit switching from TextKit 2 at runtime.
    let manager = NSLayoutManager()
    let container = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
    container.widthTracksTextView = true
    manager.addTextContainer(container)
    let storage = NSTextStorage()
    storage.addLayoutManager(manager)
    self.storage = storage
    super.init(frame: .zero, textContainer: container)
    isEditable = false
    isSelectable = false
    isScrollEnabled = false
    backgroundColor = .clear
    textContainerInset = .zero
    textContainer.lineFragmentPadding = 0
    setContentCompressionResistancePriority(.required, for: .vertical)
    addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped(_:))))
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  /// Not `setText`: that would clash with UITextView's own Objective-C setter for `text`.
  func showText(_ text: NSAttributedString) {
    if attributedText != text {
      attributedText = text
      invalidateIntrinsicContentSize()
    }
  }

  @objc private func tapped(_ recognizer: UITapGestureRecognizer) {
    guard let url = link(at: recognizer.location(in: self)) else { return }
    onLink?(url)
  }

  private func link(at point: CGPoint) -> String? {
    guard storage.length > 0 else { return nil }
    var location = point
    location.x -= textContainerInset.left
    location.y -= textContainerInset.top
    let glyph = layoutManager.glyphIndex(for: location, in: textContainer)
    // glyphIndex gives the nearest glyph even far from it: check the finger is on it.
    let bounds = layoutManager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: textContainer)
    guard bounds.insetBy(dx: -4, dy: -4).contains(location) else { return nil }
    let index = layoutManager.characterIndexForGlyph(at: glyph)
    guard index >= 0, index < storage.length else { return nil }
    return storage.attribute(chatLinkAttribute, at: index, effectiveRange: nil) as? String
  }
}

/// A code block: monospaced, in a box that scrolls sideways.
final class CodeBlockView: UIView {
  private let langLabel = UILabel()
  private let scroll = UIScrollView()
  private let codeLabel = UILabel()

  init() {
    super.init(frame: .zero)
    backgroundColor = .secondarySystemBackground
    layer.cornerRadius = 10
    layer.cornerCurve = .continuous
    clipsToBounds = true

    langLabel.font = UIFont.preferredFont(forTextStyle: .caption2)
    langLabel.textColor = .secondaryLabel
    codeLabel.font = UIFont.monospacedSystemFont(ofSize: 14, weight: .regular)
    codeLabel.textColor = .label
    codeLabel.numberOfLines = 0
    scroll.showsHorizontalScrollIndicator = true
    scroll.showsVerticalScrollIndicator = false
    scroll.alwaysBounceVertical = false
    scroll.alwaysBounceHorizontal = false

    for view in [langLabel, scroll, codeLabel] as [UIView] {
      view.translatesAutoresizingMaskIntoConstraints = false
    }
    addSubview(langLabel)
    addSubview(scroll)
    scroll.addSubview(codeLabel)

    let content = scroll.contentLayoutGuide
    let frame = scroll.frameLayoutGuide
    NSLayoutConstraint.activate([
      langLabel.topAnchor.constraint(equalTo: topAnchor, constant: 8),
      langLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
      langLabel.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -12),
      scroll.topAnchor.constraint(equalTo: langLabel.bottomAnchor, constant: 4),
      scroll.leadingAnchor.constraint(equalTo: leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: trailingAnchor),
      scroll.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -10),
      codeLabel.topAnchor.constraint(equalTo: content.topAnchor),
      codeLabel.bottomAnchor.constraint(equalTo: content.bottomAnchor),
      codeLabel.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 12),
      codeLabel.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -12),
      // Only sideways: the box is as tall as the code.
      frame.heightAnchor.constraint(equalTo: content.heightAnchor),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  func set(lang: String, code: String) {
    langLabel.text = lang.isEmpty ? "code" : lang
    // Lines never wrap: the box scrolls instead. An empty block keeps one line.
    let text = code.isEmpty ? " " : code
    if codeLabel.text != text {
      codeLabel.text = text
      codeLabel.invalidateIntrinsicContentSize()
    }
  }
}

final class RuleView: UIView {
  init() {
    super.init(frame: .zero)
    backgroundColor = .separator
    translatesAutoresizingMaskIntoConstraints = false
    heightAnchor.constraint(equalToConstant: 0.5).isActive = true
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }
}

/// "Thinking", with a band of light passing over it. Core Animation runs it; no code runs per frame.
final class ThinkingView: UIView {
  private let label = UILabel()
  private let shine = CAGradientLayer()
  private var isRunning = false

  init() {
    super.init(frame: .zero)
    label.text = "Thinking"
    label.font = UIFont.systemFont(ofSize: 16, weight: .medium)
    label.textColor = .secondaryLabel
    label.translatesAutoresizingMaskIntoConstraints = false
    addSubview(label)
    NSLayoutConstraint.activate([
      label.topAnchor.constraint(equalTo: topAnchor, constant: 4),
      label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -4),
      label.leadingAnchor.constraint(equalTo: leadingAnchor),
      label.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor),
    ])
    shine.colors = [
      UIColor.white.withAlphaComponent(0.35).cgColor,
      UIColor.white.cgColor,
      UIColor.white.withAlphaComponent(0.35).cgColor,
    ]
    shine.locations = [0, 0.15, 0.3]
    shine.startPoint = CGPoint(x: 0, y: 0.5)
    shine.endPoint = CGPoint(x: 1, y: 0.5)
    label.layer.mask = shine
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    shine.frame = label.bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // Core Animation drops animations when a view leaves the window.
    if window != nil, isRunning { addAnimation() }
  }

  func start() {
    isRunning = true
    if shine.animation(forKey: "shine") == nil { addAnimation() }
  }

  func stop() {
    isRunning = false
    shine.removeAnimation(forKey: "shine")
  }

  private func addAnimation() {
    shine.removeAnimation(forKey: "shine")
    let move = CABasicAnimation(keyPath: "locations")
    move.fromValue = [-0.3, -0.15, 0]
    move.toValue = [1, 1.15, 1.3]
    move.duration = 1.4
    move.repeatCount = .infinity
    move.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    shine.add(move, forKey: "shine")
  }
}
