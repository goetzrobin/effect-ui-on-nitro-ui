//
//  ChatScrollController.swift
//  NitroChatScroll
//
//  What the module does to one list and one dock. In short:
//
//  - The list's bottom content inset is `cover + space`. `cover` is how much
//    of the list the keyboard and the dock riding on it hide. `space` is
//    empty room after the messages, so a pinned message (the one just sent)
//    can sit at the top while its reply comes. The sums are in
//    ChatScrollMath (and src/math.ts, where they are tested).
//  - The dock moves up by `cover` with a transform. Nitro UI lays views out
//    with bounds and center, so its layout never undoes the transform. A
//    lifted view (Latest, over the list) gets the same transform.
//  - The keyboard: keyboardWillChangeFrame gives the end frame, the duration
//    and the curve, and one UIView animation moves the dock, the inset and
//    the offset together, in step with the keyboard. While a finger drags the
//    list with the keyboard up (keyboardDismissMode is .interactive), a
//    display link reads the keyboard layout guide each frame and moves the
//    dock and the inset with it; the offset is the finger's.
//  - The list opens at its end, hidden until it is there, and stays at the
//    end until a finger drags it, `pin` or `scrollToBottom`.
//  - Reports: contentOffset, contentSize and bounds are observed with
//    block KVO. A change of isAtBottom is reported on the next turn of the
//    run loop; anything else at most once per `throttleMs`, and the last
//    one after the list stops. Never inside a call from JavaScript.
//
//  Nothing here sets a UIKit value that is not finite (a NaN position makes
//  CALayer raise), and nothing asks the collection view for a row it may not
//  have.
//

internal import Dispatch
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
import QuartzCore
internal import UIKit

final class ChatScrollController: NSObject {
  static let emptyState = ChatScrollState(offset: 0, contentHeight: 0, viewportHeight: 0, space: 0, cover: 0,
                                          isAtBottom: true, isDragging: false)

  /** The scroll view in a Nitro UI view: the view itself, or the first one inside it, near the top. */
  static func findScrollView(in root: UIView) -> UIScrollView? {
    if let scrollView = root as? UIScrollView { return scrollView }
    var level: [UIView] = root.subviews
    for _ in 0..<3 {
      if let found = level.first(where: { $0 is UIScrollView }) as? UIScrollView { return found }
      level = level.flatMap { $0.subviews }
    }
    return nil
  }

  private final class FrameTarget: NSObject {
    weak var owner: ChatScrollController?

    init(owner: ChatScrollController) {
      self.owner = owner
    }

    @objc func tick(_ link: CADisplayLink) {
      guard let owner else {
        link.invalidate()
        return
      }
      owner.followKeyboardFrame()
    }
  }

  private weak var scrollView: UIScrollView?
  private weak var dock: UIView?
  /** A view over the list that moves up with the dock (Latest). */
  private weak var lifted: UIView?
  private let options: ChatScrollOptions
  private let onChange: any Callback<(ChatScrollState), Void>

  private var observations: [NSKeyValueObservation] = []
  private var notificationTokens: [NSObjectProtocol] = []
  private var displayLink: CADisplayLink?
  private var isAttached = false

  private var cover: Double = 0
  private var space: Double = 0
  private var listHeight: Double = 0
  private var isHoldingBottom = true
  private var pinned: (id: String, index: Int)?
  private var isPinScrollWaiting = false
  /** True while this controller sets the inset or offset itself, so its own changes are not taken for the list's. */
  private var isApplying = false

  private var lastReportTime: Double?
  private var lastReportedAtBottom: Bool?
  private var isReportScheduled = false
  private var isFlipReportScheduled = false
  private var isHidden = false

  private var savedDismissMode: UIScrollView.KeyboardDismissMode = .none
  private var savedBounce = false

  init(scrollView: UIScrollView, dock: UIView, options: ChatScrollOptions,
       onChange: any Callback<(ChatScrollState), Void>) {
    self.scrollView = scrollView
    self.dock = dock
    self.options = options
    self.onChange = onChange
    super.init()
  }

  // MARK: Attach and detach

  func start() {
    guard let scrollView, !isAttached else { return }
    isAttached = true
    savedDismissMode = scrollView.keyboardDismissMode
    savedBounce = scrollView.alwaysBounceVertical
    scrollView.keyboardDismissMode = .interactive
    scrollView.alwaysBounceVertical = true
    scrollView.panGestureRecognizer.addTarget(self, action: #selector(panned(_:)))
    listHeight = Double(scrollView.bounds.height)

    observations = [
      scrollView.observe(\.contentOffset, options: [.new]) { [weak self] _, _ in
        self?.offsetChanged()
      },
      scrollView.observe(\.contentSize, options: [.new]) { [weak self] _, _ in
        self?.contentChanged()
      },
      // bounds also moves with the offset; only a new height matters here.
      scrollView.observe(\.bounds, options: [.new]) { [weak self] _, _ in
        self?.boundsChanged()
      },
    ]

    let center = NotificationCenter.default
    notificationTokens = [
      center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] note in
        self?.keyboardWillChange(note)
      },
    ]

    // Opens at its end, unseen until it is there. If the content never
    // settles, it shows anyway a moment later.
    if scrollView.contentSize.height <= 0 || scrollView.bounds.height <= 0 {
      isHidden = true
      scrollView.alpha = 0
    } else {
      holdBottom()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
      self?.reveal()
    }
    // The keyboard may be up already, as when coming back to the screen.
    DispatchQueue.main.async { [weak self] in
      self?.followKeyboardFrame()
      self?.scheduleReport()
    }
  }

  func detach() {
    guard isAttached else { return }
    isAttached = false
    observations.forEach { $0.invalidate() }
    observations = []
    notificationTokens.forEach { NotificationCenter.default.removeObserver($0) }
    notificationTokens = []
    displayLink?.invalidate()
    displayLink = nil
    pinned = nil
    guard let scrollView else { return }
    scrollView.panGestureRecognizer.removeTarget(self, action: #selector(panned(_:)))
    scrollView.keyboardDismissMode = savedDismissMode
    scrollView.alwaysBounceVertical = savedBounce
    var inset = scrollView.contentInset
    inset.bottom = 0
    scrollView.contentInset = inset
    var indicators = scrollView.verticalScrollIndicatorInsets
    indicators.bottom = 0
    scrollView.verticalScrollIndicatorInsets = indicators
    scrollView.alpha = 1
    dock?.transform = .identity
    lifted?.transform = .identity
    lifted = nil
  }

  // MARK: Calls from JavaScript

  func pin(itemId: String, index: Int) {
    guard isAttached else { return }
    pinned = (itemId, index)
    isHoldingBottom = false
    isPinScrollWaiting = true
    // The list gets the row on a microtask after this JavaScript turn.
    DispatchQueue.main.async { [weak self] in
      self?.tryPinScroll()
    }
  }

  func lift(_ view: UIView) {
    guard isAttached else { return }
    lifted = view
    view.transform = dock?.transform ?? .identity
  }

  func scrollToBottom(animated: Bool) {
    guard isAttached, let scrollView else { return }
    isHoldingBottom = false
    let target = ChatScrollMath.bottomOffset(contentHeight: contentHeight, viewport: viewport)
    setOffset(target, on: scrollView, animated: animated)
  }

  func currentState() -> ChatScrollState {
    guard let scrollView else { return Self.emptyState }
    let offset = Double(scrollView.contentOffset.y)
    let height = contentHeight
    return ChatScrollState(
      offset: offset,
      contentHeight: height,
      viewportHeight: viewport,
      space: space,
      cover: cover,
      isAtBottom: ChatScrollMath.isAtBottom(offset: offset, contentHeight: height, viewport: viewport,
                                            tolerance: options.bottomTolerance),
      isDragging: scrollView.isDragging
    )
  }

  // MARK: What the list does

  private var contentHeight: Double {
    return Double(scrollView?.contentSize.height ?? 0)
  }

  private var viewport: Double {
    return ChatScrollMath.viewport(listHeight: listHeight, cover: cover)
  }

  private func offsetChanged() {
    // Bounds KVO may not fire when Nitro UI sets the list's frame; a new
    // height is noticed here too, on the next move.
    boundsChanged()
    scheduleReport()
  }

  private func contentChanged() {
    guard isAttached, let scrollView, !isApplying else { return }
    boundsChanged()
    updateSpace()
    if isPinScrollWaiting { tryPinScroll() }
    if isHoldingBottom && !scrollView.isDragging { holdBottom() }
    if isHidden && scrollView.contentSize.height > 0 {
      // Cells size themselves a turn after they are made: show the list after that.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in
        guard let self, self.isAttached else { return }
        if self.isHoldingBottom { self.holdBottom() }
        self.reveal()
      }
    }
    scheduleReport()
  }

  private func boundsChanged() {
    guard isAttached, let scrollView, !isApplying else { return }
    let height = Double(scrollView.bounds.height)
    guard height.isFinite, abs(height - listHeight) >= 0.5 else { return }
    let old = listHeight
    listHeight = height
    updateSpace()
    if isHoldingBottom {
      holdBottom()
      scheduleReport()
      return
    }
    // The list got shorter or taller (the composer grew or shrank): keep what
    // was at the bottom of the viewport there, as for the keyboard.
    if old > 0 && !scrollView.isDragging && !scrollView.isDecelerating {
      let offset = ChatScrollMath.offsetForCover(
        offset: Double(scrollView.contentOffset.y), oldCover: cover, newCover: cover + (old - height),
        listHeight: old, contentHeight: contentHeight, space: space)
      setOffset(offset, on: scrollView, animated: false)
    }
    scheduleReport()
  }

  private func holdBottom() {
    guard let scrollView, scrollView.bounds.height > 0 else { return }
    let target = ChatScrollMath.bottomOffset(contentHeight: contentHeight, viewport: viewport)
    setOffset(target, on: scrollView, animated: false)
  }

  private func reveal() {
    guard isHidden, let scrollView else { return }
    isHidden = false
    scrollView.alpha = 1
  }

  // MARK: The pinned message and the space under it

  /** The pinned row's frame in the list's content, once the list has the row. */
  private func pinnedFrame() -> CGRect? {
    guard let pinned, let collection = scrollView as? UICollectionView else { return nil }
    var path: IndexPath?
    if let source = collection.dataSource as? UICollectionViewDiffableDataSource<Int, String> {
      path = source.indexPath(for: pinned.id)
    } else if pinned.index >= 0, collection.numberOfSections > 0, pinned.index < collection.numberOfItems(inSection: 0) {
      path = IndexPath(item: pinned.index, section: 0)
    }
    guard let path, let attributes = collection.collectionViewLayout.layoutAttributesForItem(at: path) else { return nil }
    let frame = attributes.frame
    guard frame.minY.isFinite, frame.maxY.isFinite else { return nil }
    return frame
  }

  private func updateSpace() {
    guard let scrollView else { return }
    let next: Double
    if pinned == nil {
      next = 0
    } else if let frame = pinnedFrame() {
      next = ChatScrollMath.replySpace(
        viewport: viewport, contentHeight: contentHeight, pinTop: Double(frame.minY), pinBottom: Double(frame.maxY),
        topGap: options.topGap, maxPinnedHeight: options.maxPinnedHeight)
    } else {
      // The row is not in the list yet: keep the space there is.
      return
    }
    guard next.isFinite, abs(next - space) >= 0.5 else { return }
    space = next
    setBottomInset(on: scrollView)
  }

  private func tryPinScroll() {
    guard isAttached, isPinScrollWaiting, pinnedFrame() != nil else { return }
    isPinScrollWaiting = false
    // One more turn: Nitro UI's list sizes new cells on the next turn of the run loop.
    DispatchQueue.main.async { [weak self] in
      self?.runPinScroll()
    }
  }

  private func runPinScroll() {
    guard isAttached, let scrollView else { return }
    guard let frame = pinnedFrame() else {
      isPinScrollWaiting = true
      return
    }
    updateSpace()
    // A finger on the list wins: no scroll under it.
    guard !scrollView.isDragging else { return }
    let target = ChatScrollMath.pinnedOffset(
      pinTop: Double(frame.minY), pinBottom: Double(frame.maxY),
      topGap: options.topGap, maxPinnedHeight: options.maxPinnedHeight)
    // UIKit's own animated scroll: a touch stops it where it is.
    setOffset(target, on: scrollView, animated: true)
  }

  // MARK: The keyboard

  private func keyboardWillChange(_ note: Notification) {
    guard isAttached, let scrollView, let window = scrollView.window else { return }
    guard let info = note.userInfo,
          let end = (info[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
    let frame = window.convert(end, from: window.screen.coordinateSpace)
    // A keyboard that ends below the window, or has no size, is going away.
    let top = frame.height > 0 && frame.minY < window.bounds.maxY ? Double(frame.minY) : Double(window.bounds.maxY)
    guard let bottom = dockBottom() else { return }
    let duration = (info[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0.25
    let curve = (info[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
    applyCover(ChatScrollMath.cover(keyboardTop: top, dockBottom: bottom), duration: duration, curve: curve)
  }

  /** Reads where the keyboard is now from the layout guide, which follows a finger dragging it down. */
  fileprivate func followKeyboardFrame() {
    guard isAttached, let top = keyboardTop(), let bottom = dockBottom() else { return }
    applyCover(ChatScrollMath.cover(keyboardTop: top, dockBottom: bottom), duration: 0, curve: 0)
  }

  /** The keyboard's top in the window's points, from the root view's keyboard layout guide. */
  private func keyboardTop() -> Double? {
    guard let window = scrollView?.window else { return nil }
    let root: UIView = window.rootViewController?.view ?? window
    let frame = root.keyboardLayoutGuide.layoutFrame
    guard frame.width > 0, frame.minY.isFinite else { return nil }
    let top = Double(root.convert(frame, to: nil).minY)
    return top.isFinite ? top : nil
  }

  /** The dock's bottom in the window's points, as layout placed it, before the keyboard moved it. */
  private func dockBottom() -> Double? {
    guard let dock, let parent = dock.superview else { return nil }
    let point = CGPoint(x: dock.center.x, y: dock.center.y + dock.bounds.height / 2)
    let bottom = Double(parent.convert(point, to: nil).y)
    return bottom.isFinite ? bottom : nil
  }

  private func applyCover(_ next: Double, duration: Double, curve: UInt) {
    guard let scrollView, next.isFinite, abs(next - cover) >= 0.5 else { return }
    let old = cover
    let offset = Double(scrollView.contentOffset.y)
    cover = next
    // The space depends on the viewport, so it is worked out again for the new cover.
    let oldSpace = space
    if pinned != nil, let frame = pinnedFrame() {
      space = ChatScrollMath.replySpace(
        viewport: viewport, contentHeight: contentHeight, pinTop: Double(frame.minY), pinBottom: Double(frame.maxY),
        topGap: options.topGap, maxPinnedHeight: options.maxPinnedHeight)
    }
    if !space.isFinite { space = oldSpace }
    let isFingerOnList = scrollView.isDragging
    let target = isHoldingBottom
      ? ChatScrollMath.bottomOffset(contentHeight: contentHeight, viewport: viewport)
      : ChatScrollMath.offsetForCover(offset: offset, oldCover: old, newCover: next, listHeight: listHeight,
                                      contentHeight: contentHeight, space: space)
    let changes = { [weak self] in
      guard let self, let scrollView = self.scrollView else { return }
      let lift = CGAffineTransform(translationX: 0, y: CGFloat(-next))
      self.dock?.transform = lift
      self.lifted?.transform = lift
      self.setBottomInset(on: scrollView)
      // While a finger drags the list, the offset is the finger's.
      if !isFingerOnList { self.setOffset(target, on: scrollView, animated: false) }
    }
    if duration > 0 && duration.isFinite {
      let options = UIView.AnimationOptions(rawValue: curve << 16).union([.beginFromCurrentState, .allowUserInteraction])
      UIView.animate(withDuration: duration, delay: 0, options: options, animations: changes, completion: nil)
    } else {
      changes()
    }
    scheduleReport()
  }

  // MARK: Setting the list

  private func setBottomInset(on scrollView: UIScrollView) {
    let bottom = CGFloat(cover + space)
    guard bottom.isFinite, bottom >= 0 else { return }
    isApplying = true
    defer { isApplying = false }
    var inset = scrollView.contentInset
    if inset.bottom != bottom {
      inset.bottom = bottom
      scrollView.contentInset = inset
    }
    var indicators = scrollView.verticalScrollIndicatorInsets
    if indicators.bottom != CGFloat(cover) {
      indicators.bottom = CGFloat(cover)
      scrollView.verticalScrollIndicatorInsets = indicators
    }
  }

  private func setOffset(_ y: Double, on scrollView: UIScrollView, animated: Bool) {
    guard y.isFinite else { return }
    let target = CGPoint(x: scrollView.contentOffset.x, y: CGFloat(y))
    guard target.x.isFinite else { return }
    if animated {
      scrollView.setContentOffset(target, animated: true)
      return
    }
    guard abs(scrollView.contentOffset.y - target.y) >= 0.5 else { return }
    isApplying = true
    defer { isApplying = false }
    scrollView.contentOffset = target
  }

  // MARK: Fingers

  @objc private func panned(_ recognizer: UIPanGestureRecognizer) {
    guard isAttached else { return }
    switch recognizer.state {
    case .began:
      isHoldingBottom = false
      if cover > 0 && displayLink == nil {
        let link = CADisplayLink(target: FrameTarget(owner: self), selector: #selector(FrameTarget.tick(_:)))
        link.add(to: .main, forMode: .common)
        displayLink = link
      }
    case .ended, .cancelled, .failed:
      displayLink?.invalidate()
      displayLink = nil
    default:
      break
    }
    scheduleReport()
  }

  // MARK: Reports

  private func scheduleReport() {
    guard isAttached else { return }
    let state = currentState()
    if state.isAtBottom != lastReportedAtBottom {
      // At once, but not inside the call that changed it.
      guard !isFlipReportScheduled else { return }
      isFlipReportScheduled = true
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.isFlipReportScheduled = false
        self.report()
      }
      return
    }
    guard !isReportScheduled else { return }
    isReportScheduled = true
    let now = CACurrentMediaTime() * 1000
    let delay = ChatScrollMath.reportDelay(now: now, lastReport: lastReportTime, throttleMs: options.throttleMs)
    DispatchQueue.main.asyncAfter(deadline: .now() + delay / 1000) { [weak self] in
      guard let self else { return }
      self.isReportScheduled = false
      self.report()
    }
  }

  private func report() {
    guard isAttached else { return }
    let state = currentState()
    lastReportTime = CACurrentMediaTime() * 1000
    lastReportedAtBottom = state.isAtBottom
    do {
      try onChange.callSync(state)
    } catch {
      UIErrorHandler.report(error)
    }
  }
}
