//
//  ChatScrollMath.swift
//  NitroChatView
//
//  The scroll rules as plain numbers, the same functions as src/scroll.ts,
//  where test/scroll.test.ts checks them. test/sources.test.ts checks that
//  the names and thresholds here match the TypeScript.
//

internal import UIKit

enum ChatScrollMath {
  /// The latest button shows once the latest content is more than this far below the visible bottom.
  static let latestShow: CGFloat = 120
  /// And hides again once it is closer than this; in between it keeps its state.
  static let latestHide: CGFloat = 40

  /// How far the latest content (reply room included) is below what can be seen:
  /// the distance to the highest offset the list allows.
  static func distanceToLatest(offset: CGFloat, contentHeight: CGFloat, insetBottom: CGFloat, boundsHeight: CGFloat) -> CGFloat {
    max(0, contentHeight + insetBottom - boundsHeight - offset)
  }

  /// Whether the latest button shows, from whether it showed before.
  static func showsLatest(shown: Bool, distance: CGFloat, isSendScrolling: Bool) -> Bool {
    if isSendScrolling { return false }
    if distance > latestShow { return true }
    if distance < latestHide { return false }
    return shown
  }

  /// The empty room under a pinned user message. Shrinks by exactly as much as the reply grows.
  static func replyRoom(viewport: CGFloat, contentHeight: CGFloat, pinnedTop: CGFloat) -> CGFloat {
    max(0, viewport - (contentHeight - pinnedTop))
  }

  /// The offset that puts the pinned message's top at the top of the viewport.
  static func pinnedOffset(pinnedTop: CGFloat, insetTop: CGFloat) -> CGFloat {
    pinnedTop - insetTop
  }
}
