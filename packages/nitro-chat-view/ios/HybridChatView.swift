//
//  HybridChatView.swift
//  NitroChatView
//
//  The Nitro view: calls from JavaScript go to the surface; events from the
//  surface go back through the one listener. Nothing here runs per frame.
//

internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridChatView: HybridChatViewSpec {
  typealias AllowedChildrenType = any View

  let view = ChatSurface()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    try super.init()
  }

  var placeholder: String = "Message" {
    didSet {
      let text = placeholder
      onMain { [view] in view.composer.placeholder = text }
    }
  }

  var showsMic = true {
    didSet {
      let shows = showsMic
      onMain { [view] in view.composer.showsMic = shows }
    }
  }

  var showsAttach = true {
    didSet {
      let shows = showsAttach
      onMain { [view] in view.composer.showsAttach = shows }
    }
  }

  var isStreaming = false {
    didSet {
      let streaming = isStreaming
      onMain { [view] in view.composer.setStreaming(streaming) }
    }
  }

  var notice: String = "" {
    didSet {
      let text = notice
      onMain { [view] in view.setNotice(text) }
    }
  }

  func setMessages(json: String) throws {
    guard let messages = ChatWire.messages(json) else { return }
    onMain { [view] in view.setMessages(messages) }
  }

  func setMessage(id: String, json: String) throws {
    guard let message = ChatWire.message(json) else { return }
    onMain { [view] in view.setMessage(id, message) }
  }

  func appendToMessage(id: String, json: String) throws {
    guard let tail = ChatWire.tail(json) else { return }
    onMain { [view] in view.appendToMessage(id, tail) }
  }

  func setComposerText(text: String) throws {
    onMain { [view] in view.composer.setText(text) }
  }

  func setComposerAttachments(json: String) throws {
    guard let attachments = ChatWire.attachments(json) else { return }
    onMain { [view] in view.setComposerAttachments(attachments) }
  }

  func scrollToLatest(animated: Bool) throws {
    onMain { [view] in view.scrollToLatest(animated: animated) }
  }

  func setOnEvent(listener: any Callback<(ChatViewEvent), Void>) throws {
    onMain { [view] in
      view.onEvent = { event in
        do {
          try listener.callSync(event)
        } catch {
          UIErrorHandler.report(error)
        }
      }
    }
  }
}

/// JavaScript runs on the main thread, so this runs at once. Should a call
/// ever come from another thread, UIKit still only sees the main thread.
func onMain(_ work: @escaping () -> Void) {
  if Thread.isMainThread {
    work()
  } else {
    DispatchQueue.main.async(execute: work)
  }
}
