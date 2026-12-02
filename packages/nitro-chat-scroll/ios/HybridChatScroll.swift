//
//  HybridChatScroll.swift
//  NitroChatScroll
//
//  The scrolling of a chat app for a Nitro UI list. JavaScript passes two
//  Nitro UI `View`s: the list and the dock (the view holding the composer).
//  Their `view` is the UIView, as in nitro-fluid. Nitro UI's ListView keeps
//  a UICollectionView (a UIScrollView) inside its own view; the controller
//  finds it there and works on it without taking its delegate, which Nitro
//  UI's list keeps for itself.
//
//  All calls come on the main thread, which is the JavaScript thread. The
//  work is in ChatScrollController.
//

internal import Dispatch
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridChatScroll: HybridChatScrollSpec {
  private var controller: ChatScrollController?

  var handlesKeyboard: Bool {
    return true
  }

  var state: ChatScrollState {
    return controller?.currentState() ?? ChatScrollController.emptyState
  }

  func attach(list: any HybridViewSpec, dock: any HybridViewSpec, options: ChatScrollOptions,
              onChange: any Callback<(ChatScrollState), Void>) throws {
    controller?.detach()
    controller = nil
    guard let scrollView = ChatScrollController.findScrollView(in: list.view) else {
      throw RuntimeError("ChatScroll: the list view has no scroll view in it.")
    }
    let made = ChatScrollController(scrollView: scrollView, dock: dock.view, options: options, onChange: onChange)
    controller = made
    made.start()
  }

  func lift(view: any HybridViewSpec) throws {
    controller?.lift(view.view)
  }

  func detach() throws {
    controller?.detach()
    controller = nil
  }

  func pin(itemId: String, index: Double) throws {
    // Int(_:) traps on a value it cannot hold; a bad index only loses the fallback.
    let row = index.isFinite && index >= 0 && index < 1_000_000_000 ? Int(index) : -1
    controller?.pin(itemId: itemId, index: row)
  }

  func scrollToBottom(animated: Bool) throws {
    controller?.scrollToBottom(animated: animated)
  }

  deinit {
    // UIKit work belongs on the main thread, wherever the object is let go.
    guard let controller else { return }
    if Thread.isMainThread {
      controller.detach()
    } else {
      DispatchQueue.main.async { controller.detach() }
    }
  }
}
