//
//  ChatMessageCell.swift
//  NitroChatView
//
//  One message. A user message is a dark bubble on the right; a reply is
//  full width with no bubble, as in ChatGPT's and Claude's apps. While a
//  reply waits for its first word the cell shows a shimmering "Thinking".
//
//  From top to bottom, in one vertical stack: the message's attachments
//  (thumbnails and file cards), the bubble, the note, and under a finished
//  reply its action row (Copy, Retry, Good, Bad, Share).
//
//  Reply text is selectable: a long press selects words, and the edit menu
//  has "Ask Sam about this", which sends the selection to JavaScript. So a
//  reply has no long-press menu of its own; its actions are in the row. A
//  user message keeps a menu on its bubble: Copy and Edit.
//
//  Each piece of the message (ChatMarkdown) is one subview of the bubble's
//  stack. When the message changes, pieces of the same kind keep their view
//  and only get new text, so a streaming reply does not rebuild its views
//  on every word.
//

internal import UIKit

final class ChatMessageCell: UICollectionViewCell, UIContextMenuInteractionDelegate {
  static let reuseIdentifier = "NitroChatMessageCell"

  /// A message action for JavaScript: `copy`, `retry`, `good`, `bad`, `share` or `edit`.
  var onAction: ((String, String) -> Void)?
  /// Share was pressed: the text to share and the button to anchor the share sheet on.
  var onShare: ((String, UIView) -> Void)?
  /// "Ask Sam about this" on selected text: the message's id and the selection.
  var onAsk: ((String, String) -> Void)?
  var onLink: ((String) -> Void)?
  var onOpenAttachment: ((WireAttachment, [WireAttachment]) -> Void)?

  private let column = UIStackView()
  private let attachmentsView = MessageAttachmentsView()
  private let bubble = UIView()
  private let stack = UIStackView()
  private let thinking = ThinkingView()
  private let noteLabel = UILabel()
  private let actionRow = MessageActionRow()
  private var messageId = ""
  private var plainText = ""
  private var isUser = false
  private var userConstraints: [NSLayoutConstraint] = []
  private var replyConstraints: [NSLayoutConstraint] = []
  private lazy var menuInteraction = UIContextMenuInteraction(delegate: self)

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundConfiguration = UIBackgroundConfiguration.clear()
    contentView.backgroundColor = .clear

    column.axis = .vertical
    column.alignment = .fill
    column.spacing = 4
    column.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(column)

    bubble.layer.cornerRadius = 18
    bubble.layer.cornerCurve = .continuous

    stack.axis = .vertical
    stack.alignment = .fill
    stack.spacing = 8
    stack.translatesAutoresizingMaskIntoConstraints = false
    bubble.addSubview(stack)

    noteLabel.font = UIFont.preferredFont(forTextStyle: .footnote)
    noteLabel.textColor = .secondaryLabel
    noteLabel.numberOfLines = 0

    attachmentsView.isHidden = true
    attachmentsView.onOpen = { [weak self] attachment, all in self?.onOpenAttachment?(attachment, all) }
    actionRow.isHidden = true
    actionRow.onTap = { [weak self] action, button in self?.actionTapped(action, button) }

    for view in [attachmentsView, bubble, noteLabel, actionRow] as [UIView] {
      column.addArrangedSubview(view)
    }
    column.setCustomSpacing(6, after: attachmentsView)

    // Fixed insets, not layout margins: UIKit may change a cell's margins with the readable width.
    let edges = contentView
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: edges.topAnchor, constant: 6),
      column.bottomAnchor.constraint(equalTo: edges.bottomAnchor, constant: -6),
      column.leadingAnchor.constraint(equalTo: edges.leadingAnchor, constant: 16),
      column.trailingAnchor.constraint(equalTo: edges.trailingAnchor, constant: -16),
    ])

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
    // A user bubble hugs its text on the right and wraps 48 points short of the left edge.
    userConstraints = stackInsets + [
      bubble.widthAnchor.constraint(lessThanOrEqualTo: column.widthAnchor, constant: -48)
    ]
    replyConstraints = replyInsets
    NSLayoutConstraint.activate(replyConstraints)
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
    var style = ChatTextStyle(color: textColor, linkColor: message.isUser ? .systemBackground : .link)
    style.tappableLinks = message.isUser == false

    let pieces = message.isWaiting ? [] : ChatMarkdown.pieces(message.blocks, style: style)
    show(pieces, style: style, waiting: message.isWaiting)
    // A user message of attachments alone has no bubble.
    let hidesBubble = pieces.isEmpty && message.isWaiting == false && message.isUser
    if bubble.isHidden != hidesBubble { bubble.isHidden = hidesBubble }

    let attachments = message.attachments
    attachmentsView.set(attachments, trailing: message.isUser)
    if attachmentsView.isHidden != attachments.isEmpty { attachmentsView.isHidden = attachments.isEmpty }

    noteLabel.text = message.note
    if noteLabel.isHidden != message.note.isEmpty { noteLabel.isHidden = message.note.isEmpty }
    noteLabel.textAlignment = message.isUser ? .right : .left

    let showsActions = message.isUser == false && message.isDone
    if actionRow.isHidden != (showsActions == false) { actionRow.isHidden = showsActions == false }
    actionRow.setFeedback(message.feedback)
  }

  private func setRole(user: Bool) {
    guard user != isUser else { return }
    isUser = user
    column.alignment = user ? .trailing : .fill
    if user {
      NSLayoutConstraint.deactivate(replyConstraints)
      NSLayoutConstraint.activate(userConstraints)
      // Only a user bubble has a long-press menu: on a reply, a long press selects text.
      bubble.addInteraction(menuInteraction)
    } else {
      NSLayoutConstraint.deactivate(userConstraints)
      NSLayoutConstraint.activate(replyConstraints)
      bubble.removeInteraction(menuInteraction)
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
    // The bubble hugs short text; its width limit makes long text wrap.
    label.setContentHuggingPriority(UILayoutPriority(999), for: .horizontal)
    label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return label
  }

  private func makeTextView() -> ChatTextView {
    let textView = ChatTextView()
    textView.onLink = { [weak self] url in self?.onLink?(url) }
    textView.onAsk = { [weak self] text in
      guard let self, self.messageId.isEmpty == false else { return }
      self.onAsk?(self.messageId, text)
    }
    return textView
  }

  // MARK: Actions

  private func actionTapped(_ action: String, _ button: UIView) {
    let id = messageId
    guard id.isEmpty == false else { return }
    switch action {
    case "copy":
      UIPasteboard.general.string = plainText
      actionRow.showCopied()
    case "share":
      onShare?(plainText, button)
    default:
      break
    }
    onAction?(id, action)
  }

  // MARK: The user message's menu

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    let id = messageId
    let text = plainText
    guard id.isEmpty == false, isUser else { return nil }
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
      let copy = UIAction(title: "Copy", image: UIImage(systemName: "doc.on.doc")) { _ in
        UIPasteboard.general.string = text
        self?.onAction?(id, "copy")
      }
      let edit = UIAction(title: "Edit", image: UIImage(systemName: "pencil")) { _ in
        self?.onAction?(id, "edit")
      }
      return UIMenu(title: "", children: [copy, edit])
    }
  }
}

/// Under a finished reply: Copy, Retry, Good, Bad and Share, as small quiet symbols.
/// The chosen feedback shows filled and in the label colour.
final class MessageActionRow: UIView {
  /// The action's name and the button pressed (Share anchors its sheet on it).
  var onTap: ((String, UIView) -> Void)?

  private let stack = UIStackView()
  private var buttons: [String: UIButton] = [:]
  private var feedback = ""
  private static let actions: [(String, String, String)] = [
    ("copy", "doc.on.doc", "Copy"),
    ("retry", "arrow.clockwise", "Retry"),
    ("good", "hand.thumbsup", "Good response"),
    ("bad", "hand.thumbsdown", "Bad response"),
    ("share", "square.and.arrow.up", "Share"),
  ]

  init() {
    super.init(frame: .zero)
    stack.axis = .horizontal
    stack.spacing = 2
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    for (action, symbol, label) in Self.actions {
      let button = UIButton(type: .system)
      button.setImage(Self.image(symbol), for: .normal)
      button.tintColor = .secondaryLabel
      button.accessibilityLabel = label
      button.translatesAutoresizingMaskIntoConstraints = false
      button.addAction(UIAction { [weak self, weak button] _ in
        guard let self, let button else { return }
        self.onTap?(action, button)
      }, for: .touchUpInside)
      NSLayoutConstraint.activate([
        button.widthAnchor.constraint(equalToConstant: 32),
        button.heightAnchor.constraint(equalToConstant: 32),
      ])
      buttons[action] = button
      stack.addArrangedSubview(button)
    }
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: topAnchor),
      stack.bottomAnchor.constraint(equalTo: bottomAnchor),
      // The first symbol lines up with the reply's text, not its button's edge.
      stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: -8),
      stack.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  private static func image(_ symbol: String) -> UIImage? {
    UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .regular))
  }

  func setFeedback(_ chosen: String) {
    guard chosen != feedback else { return }
    feedback = chosen
    for (action, symbol) in [("good", "hand.thumbsup"), ("bad", "hand.thumbsdown")] {
      guard let button = buttons[action] else { continue }
      let isChosen = chosen == action
      button.setImage(Self.image(isChosen ? "\(symbol).fill" : symbol), for: .normal)
      button.tintColor = isChosen ? .label : .secondaryLabel
      button.accessibilityTraits = isChosen ? [.button, .selected] : [.button]
    }
  }

  /// A check in place of Copy for a moment.
  func showCopied() {
    guard let button = buttons["copy"] else { return }
    button.setImage(Self.image("checkmark"), for: .normal)
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak button] in
      button?.setImage(Self.image("doc.on.doc"), for: .normal)
    }
  }
}

/// Text in a reply. Selectable, not editable: a long press selects words,
/// and the edit menu has "Ask Sam about this". A tap on a link opens it
/// through the delegate (the text carries UIKit's `.link`).
final class ChatTextView: UITextView, UITextViewDelegate {
  var onLink: ((String) -> Void)?
  var onAsk: ((String) -> Void)?
  /// The view does not keep its text storage alive itself when given its own container.
  private let storage: NSTextStorage

  init() {
    // TextKit 1, built by hand, as before selection: it measures the same as the label-like layout it replaced.
    let manager = NSLayoutManager()
    let container = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
    container.widthTracksTextView = true
    manager.addTextContainer(container)
    let storage = NSTextStorage()
    storage.addLayoutManager(manager)
    self.storage = storage
    super.init(frame: .zero, textContainer: container)
    isEditable = false
    isSelectable = true
    isScrollEnabled = false
    backgroundColor = .clear
    textContainerInset = .zero
    textContainer.lineFragmentPadding = 0
    linkTextAttributes = [.foregroundColor: UIColor.link, .underlineStyle: NSUnderlineStyle.single.rawValue]
    delegate = self
    setContentCompressionResistancePriority(.required, for: .vertical)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  /// Not `setText`: that would clash with UITextView's own Objective-C setter for `text`.
  /// Setting the same text again would drop a selection, so it is set only when it changed.
  func showText(_ text: NSAttributedString) {
    if attributedText != text {
      attributedText = text
      invalidateIntrinsicContentSize()
    }
  }

  // MARK: The edit menu

  func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
    let whole = textView.attributedText?.string ?? ""
    let length = (whole as NSString).length
    // Checked before reading: a range past the end would raise an Objective-C exception.
    guard range.location != NSNotFound, range.length > 0, range.location >= 0, NSMaxRange(range) <= length else {
      return UIMenu(children: suggestedActions)
    }
    let selected = (whole as NSString).substring(with: range).replacingOccurrences(of: "\u{200B}", with: "")
    guard selected.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false else {
      return UIMenu(children: suggestedActions)
    }
    let ask = UIAction(title: "Ask Sam about this", image: UIImage(systemName: "text.quote")) { [weak self] _ in
      self?.onAsk?(selected)
    }
    return UIMenu(children: [ask] + suggestedActions)
  }

  // MARK: Links

  @available(iOS 17.0, *)
  func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
    guard case .link(let url) = textItem.content else { return defaultAction }
    return UIAction { [weak self] _ in self?.onLink?(url.absoluteString) }
  }

  /// iOS 16: the same, through the older delegate method.
  func textView(_ textView: UITextView, shouldInteractWith URL: URL, in characterRange: NSRange, interaction: UITextItemInteraction) -> Bool {
    if interaction == .invokeDefaultAction {
      onLink?(URL.absoluteString)
    }
    return false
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
