//
//  ChatComposer.swift
//  NitroChatView
//
//  The bar at the bottom: attach, a text view that grows to five lines and
//  then scrolls, mic, and Send (Stop while a reply streams). Liquid Glass
//  behind it on iOS 26 and later, a blur before that.
//
//  The composer does not clear itself on Send: JavaScript owns the text
//  and sets it back to empty through setComposerText.
//

internal import UIKit

final class ChatComposer: UIView, UITextViewDelegate {
  var onSend: ((String) -> Void)?
  var onChange: ((String) -> Void)?
  var onMic: (() -> Void)?
  var onAttach: (() -> Void)?
  var onStop: (() -> Void)?

  let textView = UITextView()
  private let background: UIVisualEffectView
  private let stack = UIStackView()
  private let placeholderLabel = UILabel()
  private let attachButton = UIButton(type: .system)
  private let micButton = UIButton(type: .system)
  private let sendButton = UIButton(type: .system)
  private var heightConstraint: NSLayoutConstraint!
  private var isStreaming = false
  private let font = UIFont.systemFont(ofSize: 16)
  private let textInsets = UIEdgeInsets(top: 8, left: 6, bottom: 8, right: 6)
  private let maxLines: CGFloat = 5

  override init(frame: CGRect) {
    background = UIVisualEffectView(effect: ChatComposer.backgroundEffect())
    super.init(frame: frame)

    background.translatesAutoresizingMaskIntoConstraints = false
    background.layer.cornerRadius = 22
    background.layer.cornerCurve = .continuous
    background.clipsToBounds = true
    addSubview(background)

    textView.font = font
    textView.backgroundColor = .clear
    textView.textContainerInset = textInsets
    textView.isScrollEnabled = false
    textView.delegate = self
    textView.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    placeholderLabel.font = font
    placeholderLabel.textColor = .placeholderText
    placeholderLabel.text = "Message"
    placeholderLabel.translatesAutoresizingMaskIntoConstraints = false
    textView.addSubview(placeholderLabel)

    configure(attachButton, symbol: "plus", filled: false)
    configure(micButton, symbol: "mic.fill", filled: false)
    configure(sendButton, symbol: "arrow.up", filled: true)
    attachButton.addTarget(self, action: #selector(attachTapped), for: .touchUpInside)
    micButton.addTarget(self, action: #selector(micTapped), for: .touchUpInside)
    sendButton.addTarget(self, action: #selector(sendTapped), for: .touchUpInside)
    attachButton.accessibilityLabel = "Attach"
    micButton.accessibilityLabel = "Dictate"
    sendButton.accessibilityLabel = "Send"

    stack.axis = .horizontal
    stack.alignment = .bottom
    stack.spacing = 4
    stack.translatesAutoresizingMaskIntoConstraints = false
    for view in [attachButton, textView, micButton, sendButton] as [UIView] {
      stack.addArrangedSubview(view)
    }
    background.contentView.addSubview(stack)

    heightConstraint = textView.heightAnchor.constraint(equalToConstant: minHeight)
    NSLayoutConstraint.activate([
      background.topAnchor.constraint(equalTo: topAnchor),
      background.bottomAnchor.constraint(equalTo: bottomAnchor),
      background.leadingAnchor.constraint(equalTo: leadingAnchor),
      background.trailingAnchor.constraint(equalTo: trailingAnchor),
      stack.topAnchor.constraint(equalTo: background.contentView.topAnchor, constant: 4),
      stack.bottomAnchor.constraint(equalTo: background.contentView.bottomAnchor, constant: -4),
      stack.leadingAnchor.constraint(equalTo: background.contentView.leadingAnchor, constant: 4),
      stack.trailingAnchor.constraint(equalTo: background.contentView.trailingAnchor, constant: -4),
      heightConstraint,
      placeholderLabel.leadingAnchor.constraint(equalTo: textView.leadingAnchor, constant: textInsets.left + textView.textContainer.lineFragmentPadding),
      placeholderLabel.topAnchor.constraint(equalTo: textView.topAnchor, constant: textInsets.top),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  private static func backgroundEffect() -> UIVisualEffect {
    if #available(iOS 26.0, *) {
      let glass = UIGlassEffect(style: .regular)
      glass.isInteractive = false
      return glass
    }
    return UIBlurEffect(style: .systemChromeMaterial)
  }

  private func configure(_ button: UIButton, symbol: String, filled: Bool) {
    let config = UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)
    button.setImage(UIImage(systemName: symbol, withConfiguration: config), for: .normal)
    button.tintColor = filled ? .systemBackground : .label
    button.backgroundColor = filled ? .label : .clear
    button.layer.cornerRadius = 18
    button.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
      button.widthAnchor.constraint(equalToConstant: 36),
      button.heightAnchor.constraint(equalToConstant: 36),
    ])
  }

  private var minHeight: CGFloat { ceil(font.lineHeight) + textInsets.top + textInsets.bottom }
  private var maxHeight: CGFloat { ceil(font.lineHeight * maxLines) + textInsets.top + textInsets.bottom }

  // MARK: From JavaScript

  var placeholder: String {
    get { placeholderLabel.text ?? "" }
    set { placeholderLabel.text = newValue }
  }

  var showsMic: Bool {
    get { !micButton.isHidden }
    set { micButton.isHidden = !newValue }
  }

  var showsAttach: Bool {
    get { !attachButton.isHidden }
    set { attachButton.isHidden = !newValue }
  }

  func setStreaming(_ streaming: Bool) {
    guard streaming != isStreaming else { return }
    isStreaming = streaming
    let config = UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)
    sendButton.setImage(UIImage(systemName: streaming ? "stop.fill" : "arrow.up", withConfiguration: config), for: .normal)
    sendButton.accessibilityLabel = streaming ? "Stop" : "Send"
  }

  /// Sets the text when it differs, with the caret at the end. Sends no change event.
  func setText(_ text: String) {
    guard textView.text != text else { return }
    textView.text = text
    textView.selectedRange = NSRange(location: (text as NSString).length, length: 0)
    textChanged()
  }

  // MARK: Sizes

  override func layoutSubviews() {
    super.layoutSubviews()
    updateHeight()
  }

  private func textChanged() {
    placeholderLabel.isHidden = textView.text.isEmpty == false
    updateHeight()
  }

  private func updateHeight() {
    let width = textView.bounds.width
    guard width > 0 else { return }
    let fit = textView.sizeThatFits(CGSize(width: width, height: CGFloat.greatestFiniteMagnitude)).height
    let height = min(maxHeight, max(minHeight, ceil(fit)))
    let scrolls = fit > maxHeight + 0.5
    if textView.isScrollEnabled != scrolls {
      textView.isScrollEnabled = scrolls
    }
    if abs(heightConstraint.constant - height) > 0.5 {
      heightConstraint.constant = height
      // The chat view under it moves its bottom inset in its own layout pass.
      superview?.setNeedsLayout()
    }
  }

  // MARK: Events

  func textViewDidChange(_ textView: UITextView) {
    textChanged()
    onChange?(textView.text)
  }

  @objc private func sendTapped() {
    if isStreaming {
      onStop?()
    } else {
      onSend?(textView.text)
    }
  }

  @objc private func micTapped() {
    onMic?()
  }

  @objc private func attachTapped() {
    onAttach?()
  }
}
