//
//  ChatSurface.swift
//  NitroChatView
//
//  The chat screen as one UIView: the transcript in a UICollectionView with
//  a list layout and a diffable data source keyed by message id, the
//  composer pinned to keyboardLayoutGuide, a notice line, and a button
//  back to the latest message.
//
//  Scrolling follows what ChatGPT's and Claude's iOS apps do:
//
//  - Opening starts at the bottom.
//  - When a new user message arrives, it scrolls to the top of the
//    viewport, and the bottom inset leaves empty room under it for the
//    reply ("reply room"). The reply streams into that room without moving
//    the list, and the room shrinks as the reply grows. Nothing follows the
//    stream after that.
//  - A finger on the list is never fought: no offset is changed while the
//    list is dragged or decelerating, except by UIKit itself.
//  - The keyboard moves the composer through the layout guide. If the
//    newest content was in view before the keyboard moved, the offset
//    moves with it, inside the same animation, so it stays in view.
//  - The latest button shows when the latest content, reply room included,
//    is more than 120 points away and hides within 40 (ChatScrollMath);
//    never while the sent message scrolls to the top.
//
//  The surface also presents what the cells and the composer ask for: the
//  photo picker and the camera (ChatAttachmentPicker), Quick Look over a
//  message's attachments, and the share sheet for a reply.
//
//  Every call from JavaScript arrives on the main thread. UIKit calls that
//  can raise an Objective-C exception (duplicate ids in a snapshot,
//  reconfiguring an id the snapshot lacks, asking for items in a section
//  that does not exist) are checked first.
//

internal import UIKit

/// Tells the surface each time the list lays out, which is when the content size can change.
final class ChatCollectionView: UICollectionView {
  var onLayout: (() -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    onLayout?()
  }
}

final class ChatSurface: UIView, UICollectionViewDelegate {
  var onEvent: ((ChatViewEvent) -> Void)?

  let composer = ChatComposer()
  private let collectionView: ChatCollectionView
  private var dataSource: UICollectionViewDiffableDataSource<Int, String>!
  private let noticeLabel = UILabel()
  private let latestButton = UIButton(type: .system)
  private let picker = ChatAttachmentPicker()
  private let preview = ChatPreview()

  private var order: [String] = []
  private var messages: [String: WireMessage] = [:]
  private var hasShownMessages = false
  private var needsInitialScroll = false
  /// The user message held at the top after it was sent.
  private var pinnedId: String?
  /// The height of what covers the list's bottom: composer, notice and the gap above them.
  private var obstruction: CGFloat = 0
  private var isAtBottom = true
  private var isUpdatingInsets = false
  /// The latest button's state, kept between measures for its hysteresis (ChatScrollMath).
  private var latestShown = false
  /// The sent message is scrolling to the top: the latest button stays hidden until it lands.
  private var isSendScrolling = false
  /// Since the last send nobody has scrolled: the pinned message is held at the top while reply room shows.
  private var isHoldingPin = false

  override init(frame: CGRect) {
    var config = UICollectionLayoutListConfiguration(appearance: .plain)
    config.showsSeparators = false
    config.backgroundColor = .clear
    let layout = UICollectionViewCompositionalLayout.list(using: config)
    collectionView = ChatCollectionView(frame: .zero, collectionViewLayout: layout)
    super.init(frame: frame)
    backgroundColor = .systemBackground

    collectionView.backgroundColor = .clear
    collectionView.contentInsetAdjustmentBehavior = .never
    collectionView.contentInset = UIEdgeInsets(top: 8, left: 0, bottom: 0, right: 0)
    collectionView.keyboardDismissMode = .interactive
    collectionView.alwaysBounceVertical = true
    collectionView.allowsSelection = false
    collectionView.delegate = self
    collectionView.onLayout = { [weak self] in self?.updateInsets() }

    let registration = UICollectionView.CellRegistration<ChatMessageCell, String> { [weak self] cell, _, id in
      self?.configure(cell, id: id)
    }
    dataSource = UICollectionViewDiffableDataSource<Int, String>(collectionView: collectionView) { collectionView, indexPath, id in
      collectionView.dequeueConfiguredReusableCell(using: registration, for: indexPath, item: id)
    }

    noticeLabel.font = UIFont.preferredFont(forTextStyle: .footnote)
    noticeLabel.textColor = .secondaryLabel
    noticeLabel.textAlignment = .center
    noticeLabel.numberOfLines = 2
    noticeLabel.isHidden = true

    let config15 = UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)
    latestButton.setImage(UIImage(systemName: "arrow.down", withConfiguration: config15), for: .normal)
    latestButton.tintColor = .label
    latestButton.backgroundColor = .secondarySystemBackground
    latestButton.layer.cornerRadius = 18
    latestButton.layer.borderWidth = 0.5
    latestButton.layer.borderColor = UIColor.separator.cgColor
    latestButton.accessibilityLabel = "Latest"
    latestButton.alpha = 0
    latestButton.isUserInteractionEnabled = false
    latestButton.addTarget(self, action: #selector(latestTapped), for: .touchUpInside)

    for view in [collectionView, latestButton, noticeLabel, composer] as [UIView] {
      view.translatesAutoresizingMaskIntoConstraints = false
      addSubview(view)
    }
    NSLayoutConstraint.activate([
      collectionView.topAnchor.constraint(equalTo: topAnchor),
      collectionView.bottomAnchor.constraint(equalTo: bottomAnchor),
      collectionView.leadingAnchor.constraint(equalTo: leadingAnchor),
      collectionView.trailingAnchor.constraint(equalTo: trailingAnchor),
      composer.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
      composer.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
      // The keyboard moves this guide; with the keyboard down it is the safe area's bottom.
      composer.bottomAnchor.constraint(equalTo: keyboardLayoutGuide.topAnchor, constant: -8),
      noticeLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 20),
      noticeLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -20),
      noticeLabel.bottomAnchor.constraint(equalTo: composer.topAnchor, constant: -6),
      latestButton.centerXAnchor.constraint(equalTo: centerXAnchor),
      latestButton.bottomAnchor.constraint(equalTo: noticeLabel.topAnchor, constant: -10),
      latestButton.widthAnchor.constraint(equalToConstant: 36),
      latestButton.heightAnchor.constraint(equalToConstant: 36),
    ])

    composer.onSend = { [weak self] text in self?.emit(.send, text: text) }
    composer.onChange = { [weak self] text in self?.emit(.changetext, text: text) }
    composer.onMic = { [weak self] in self?.emit(.micpressed) }
    composer.onAttachSource = { [weak self] source in self?.attach(from: source) }
    composer.onRemoveAttachment = { [weak self] id in self?.emit(.attachmentremoved, id: id) }
    composer.onStop = { [weak self] in self?.emit(.stoppressed) }
    picker.onPicked = { [weak self] attachments in
      self?.emit(.attachmentspicked, text: ChatWire.json(attachments))
    }
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  // MARK: Messages

  func setMessages(_ list: [WireMessage]) {
    // A snapshot with an id twice raises an exception: keep the first.
    var seen = Set<String>()
    var unique: [WireMessage] = []
    for message in list where seen.insert(message.id).inserted {
      unique.append(message)
    }
    let applied = dataSource.snapshot()
    let before = Set(order)
    let isFirst = hasShownMessages == false && unique.isEmpty == false
    let newUser = hasShownMessages ? unique.last(where: { $0.isUser && before.contains($0.id) == false }) : nil
    let changed = unique.filter { message in
      before.contains(message.id) && messages[message.id] != message && applied.indexOfItem(message.id) != nil
    }.map(\.id)

    messages = Dictionary(uniqueKeysWithValues: unique.map { ($0.id, $0) })
    order = unique.map(\.id)
    if let pinned = pinnedId, messages[pinned] == nil {
      pinnedId = nil
    }

    var snapshot = NSDiffableDataSourceSnapshot<Int, String>()
    snapshot.appendSections([0])
    snapshot.appendItems(order, toSection: 0)
    if changed.isEmpty == false {
      snapshot.reconfigureItems(changed)
    }
    UIView.performWithoutAnimation {
      dataSource.apply(snapshot, animatingDifferences: false)
    }
    if unique.isEmpty == false {
      hasShownMessages = true
    }
    if isFirst {
      needsInitialScroll = true
      setNeedsLayout()
    }
    if let newUser {
      pin(newUser.id)
    }
    updateInsets()
  }

  func setMessage(_ id: String, _ message: WireMessage) {
    guard message.id == id, let current = messages[id], current != message else { return }
    messages[id] = message
    reconfigure(id)
  }

  func appendToMessage(_ id: String, _ tail: WireTail) {
    guard let current = messages[id] else { return }
    setMessage(id, ChatWire.apply(tail, to: current))
  }

  /// Draws one message again in its cell, and sizes it in the same pass,
  /// without animation. The reply room shrinks by exactly what the cell grew
  /// (ChatScrollMath.replyRoom), so the highest offset stays and nothing
  /// above the reply moves; holdPin corrects the offset only if it did.
  private func reconfigure(_ id: String) {
    var snapshot = dataSource.snapshot()
    guard snapshot.indexOfItem(id) != nil else { return }
    snapshot.reconfigureItems([id])
    UIView.performWithoutAnimation {
      dataSource.apply(snapshot, animatingDifferences: false)
      collectionView.layoutIfNeeded()
    }
    updateInsets()
  }

  private func configure(_ cell: ChatMessageCell, id: String) {
    guard let message = messages[id] else { return }
    cell.configure(message)
    cell.onAction = { [weak self] id, action in self?.emit(.contextaction, id: id, action: action) }
    cell.onLink = { [weak self] url in self?.emit(.linkpressed, url: url) }
    cell.onAsk = { [weak self] id, text in self?.emit(.askabout, text: text, id: id) }
    cell.onShare = { [weak self] text, button in self?.share(text, from: button) }
    cell.onOpenAttachment = { [weak self] attachment, all in
      guard let self, let presenter = self.presenter() else { return }
      self.preview.show(attachment, among: all, from: presenter)
    }
  }

  // MARK: Presenting

  /// The view controller to present pickers and sheets from: the top of this view's window.
  private func presenter() -> UIViewController? {
    var top = window?.rootViewController
    while let presented = top?.presentedViewController, presented.isBeingDismissed == false {
      top = presented
    }
    return top
  }

  /// Photos and the camera are picked here; Files goes to JavaScript, which opens nitro-system's document picker.
  private func attach(from source: String) {
    switch source {
    case "photos":
      guard let presenter = presenter() else { return }
      picker.pickPhotos(from: presenter)
    case "camera":
      guard ChatAttachmentPicker.canUseCamera, let presenter = presenter() else { return }
      picker.takePhoto(from: presenter)
    default:
      emit(.attachpressed, action: "files")
    }
  }

  private func share(_ text: String, from button: UIView) {
    guard text.isEmpty == false, let presenter = presenter() else { return }
    let sheet = UIActivityViewController(activityItems: [text], applicationActivities: nil)
    // On iPad the sheet is a popover and needs an anchor, or UIKit raises an exception.
    sheet.popoverPresentationController?.sourceView = button
    sheet.popoverPresentationController?.sourceRect = button.bounds
    presenter.present(sheet, animated: true)
  }

  // MARK: From JavaScript

  func setComposerAttachments(_ list: [WireAttachment]) {
    composer.setAttachments(list)
    setNeedsLayout()
  }

  func setNotice(_ text: String) {
    guard noticeLabel.text != text else { return }
    noticeLabel.text = text
    noticeLabel.isHidden = text.isEmpty
    setNeedsLayout()
  }

  /// Scrolls to the highest offset: the end of the content, or the reply room's end while it shows.
  func scrollToLatest(animated: Bool) {
    guard collectionView.bounds.height > 0 else { return }
    let target = clamp(.greatestFiniteMagnitude)
    collectionView.setContentOffset(CGPoint(x: collectionView.contentOffset.x, y: target), animated: animated)
  }

  // MARK: Layout and insets

  override func layoutSubviews() {
    super.layoutSubviews()
    updateInsets()
    if needsInitialScroll, bounds.height > 0, order.isEmpty == false {
      needsInitialScroll = false
      collectionView.layoutIfNeeded()
      scrollToLatest(animated: false)
      // Self-sizing cells settle over a pass or two: look again on the next turn.
      DispatchQueue.main.async { [weak self] in
        guard let self, self.isUserScrolling == false else { return }
        self.collectionView.layoutIfNeeded()
        self.scrollToLatest(animated: false)
      }
    }
  }

  private var isUserScrolling: Bool {
    collectionView.isTracking || collectionView.isDragging || collectionView.isDecelerating
  }

  /// What covers the list's bottom edge: from the top of the notice (or the composer) to the bottom of the view.
  private func currentObstruction() -> CGFloat {
    let top = noticeLabel.isHidden ? composer.frame.minY : noticeLabel.frame.minY
    return max(0, bounds.height - top) + 8
  }

  /// The empty room under a pinned user message, so its top can sit at the top of the viewport.
  private func replyRoom(for obstruction: CGFloat) -> CGFloat {
    guard let id = pinnedId, let frame = itemFrame(id) else { return 0 }
    let viewport = collectionView.bounds.height - collectionView.contentInset.top - obstruction
    return ChatScrollMath.replyRoom(viewport: viewport, contentHeight: collectionView.contentSize.height, pinnedTop: frame.minY)
  }

  private func itemFrame(_ id: String) -> CGRect? {
    guard let index = order.firstIndex(of: id), collectionView.numberOfSections > 0,
      index < collectionView.numberOfItems(inSection: 0)
    else { return nil }
    return collectionView.layoutAttributesForItem(at: IndexPath(item: index, section: 0))?.frame
  }

  private func updateInsets() {
    guard isUpdatingInsets == false, bounds.height > 0 else { return }
    isUpdatingInsets = true
    defer { isUpdatingInsets = false }

    let next = currentObstruction()
    let delta = next - obstruction
    // Measured before the change: was the newest content in view?
    let wasAtBottom = isBottomVisible(obstruction: obstruction)
    let inset = next + replyRoom(for: next)
    if abs(collectionView.contentInset.bottom - inset) > 0.5 {
      collectionView.contentInset.bottom = inset
    }
    if abs(delta) > 0.5 {
      obstruction = next
      collectionView.verticalScrollIndicatorInsets.bottom = next
      // The keyboard or the composer moved, inside UIKit's keyboard animation.
      // Rising: if the newest content was in view, scroll just enough to keep
      // it in view (reply room under a pinned message takes up the change
      // first). Falling: only clamp, so the content rests on the composer.
      // Never while a finger is on the list, an interactive dismiss included.
      if hasShownMessages, isUserScrolling == false {
        let offset = collectionView.contentOffset.y
        var target = offset
        if delta > 0, wasAtBottom {
          target = max(target, collectionView.contentSize.height - (collectionView.bounds.height - next))
        }
        target = clamp(target)
        if abs(target - offset) > 0.5 {
          collectionView.contentOffset = CGPoint(x: collectionView.contentOffset.x, y: target)
        }
      }
    }
    holdPin()
    updateAtBottom()
  }

  /// While reply room shows and nobody has scrolled since the send, keeps the
  /// pinned message's laid-out top at the top of the viewport. The offset is
  /// changed only if the message moved (a cell above settled its size).
  private func holdPin() {
    guard isHoldingPin, isSendScrolling == false, isUserScrolling == false, let id = pinnedId else { return }
    guard collectionView.contentInset.bottom - obstruction > 0.5, let frame = itemFrame(id) else { return }
    let target = clamp(ChatScrollMath.pinnedOffset(pinnedTop: frame.minY, insetTop: collectionView.contentInset.top))
    if abs(target - collectionView.contentOffset.y) > 0.5 {
      collectionView.contentOffset = CGPoint(x: collectionView.contentOffset.x, y: target)
    }
  }

  private func isBottomVisible(obstruction: CGFloat) -> Bool {
    let visibleBottom = collectionView.contentOffset.y + collectionView.bounds.height - obstruction
    return visibleBottom >= collectionView.contentSize.height - 24
  }

  private func clamp(_ y: CGFloat) -> CGFloat {
    let low = -collectionView.contentInset.top
    let high = max(low, collectionView.contentSize.height + collectionView.contentInset.bottom - collectionView.bounds.height)
    return min(high, max(low, y))
  }

  /// Scrolls the new user message to the top; the reply room under it fills the rest of the viewport.
  /// The target is the cell's laid-out frame, read after layout, not an estimate; when the
  /// animation lands the frame is read again and the offset corrected if a size settled.
  private func pin(_ id: String) {
    pinnedId = id
    isHoldingPin = true
    UIView.performWithoutAnimation {
      collectionView.layoutIfNeeded()
    }
    updateInsets()
    guard let frame = itemFrame(id) else { return }
    let target = clamp(ChatScrollMath.pinnedOffset(pinnedTop: frame.minY, insetTop: collectionView.contentInset.top))
    guard abs(target - collectionView.contentOffset.y) > 0.5 else {
      updateAtBottom()
      return
    }
    isSendScrolling = true
    updateAtBottom()
    collectionView.setContentOffset(CGPoint(x: collectionView.contentOffset.x, y: target), animated: true)
    // Should UIKit not report the end of the animation (an interrupted scroll), do not hide the button for good.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
      guard let self, self.isSendScrolling else { return }
      self.sendScrollEnded()
    }
  }

  private func sendScrollEnded() {
    isSendScrolling = false
    collectionView.layoutIfNeeded()
    updateInsets()
  }

  // MARK: At the bottom, or not

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    updateAtBottom()
  }

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    // A finger takes over: no more holding the sent message, and the button may show at once.
    isHoldingPin = false
    isSendScrolling = false
  }

  func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
    if isSendScrolling { sendScrollEnded() }
  }

  /// The latest button and `scrolledAway` follow the distance to the latest content, reply room
  /// included, with hysteresis: shown past 120 points, hidden within 40 (ChatScrollMath).
  private func updateAtBottom() {
    guard hasShownMessages else { return }
    let distance = ChatScrollMath.distanceToLatest(
      offset: collectionView.contentOffset.y,
      contentHeight: collectionView.contentSize.height,
      insetBottom: collectionView.contentInset.bottom,
      boundsHeight: collectionView.bounds.height)
    latestShown = ChatScrollMath.showsLatest(shown: latestShown, distance: distance, isSendScrolling: isSendScrolling)
    showLatestButton(latestShown)
    let atBottom = latestShown == false
    guard atBottom != isAtBottom else { return }
    isAtBottom = atBottom
    // Often inside a layout pass that JavaScript started: tell it on the next turn, not inside its own call.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isAtBottom == atBottom else { return }
      self.emit(.scrolledaway, isAtBottom: atBottom)
    }
  }

  private func showLatestButton(_ show: Bool) {
    guard latestButton.isUserInteractionEnabled != show else { return }
    latestButton.isUserInteractionEnabled = show
    UIView.animate(withDuration: 0.2) {
      self.latestButton.alpha = show ? 1 : 0
    }
  }

  @objc private func latestTapped() {
    isHoldingPin = false
    scrollToLatest(animated: true)
  }

  // MARK: Events

  private func emit(
    _ kind: ChatViewEventKind, text: String = "", id: String = "", action: String = "", url: String = "", isAtBottom: Bool = false
  ) {
    onEvent?(ChatViewEvent(kind: kind, text: text, id: id, action: action, url: url, isAtBottom: isAtBottom))
  }
}
