//
//  ChatScrollMath.swift
//  NitroChatScroll
//
//  The arithmetic of a chat list. The same sums, line for line, as
//  src/math.ts, where they are tested. Change both together.
//

internal import Foundation

enum ChatScrollMath {
  static func viewport(listHeight: Double, cover: Double) -> Double {
    return max(0, listHeight - cover)
  }

  static func shownTop(pinTop: Double, pinBottom: Double, maxPinnedHeight: Double) -> Double {
    return max(pinTop, pinBottom - maxPinnedHeight)
  }

  static func pinnedOffset(pinTop: Double, pinBottom: Double, topGap: Double, maxPinnedHeight: Double) -> Double {
    return max(0, shownTop(pinTop: pinTop, pinBottom: pinBottom, maxPinnedHeight: maxPinnedHeight) - topGap)
  }

  static func replySpace(viewport: Double, contentHeight: Double, pinTop: Double, pinBottom: Double,
                         topGap: Double, maxPinnedHeight: Double) -> Double {
    let below = contentHeight - shownTop(pinTop: pinTop, pinBottom: pinBottom, maxPinnedHeight: maxPinnedHeight)
    return max(0, viewport - topGap - below)
  }

  static func maxOffset(contentHeight: Double, space: Double, viewport: Double) -> Double {
    return max(0, contentHeight + space - viewport)
  }

  static func bottomOffset(contentHeight: Double, viewport: Double) -> Double {
    return max(0, contentHeight - viewport)
  }

  static func isAtBottom(offset: Double, contentHeight: Double, viewport: Double, tolerance: Double) -> Bool {
    return offset + viewport >= contentHeight - tolerance
  }

  static func cover(keyboardTop: Double, dockBottom: Double) -> Double {
    return max(0, dockBottom - keyboardTop)
  }

  static func offsetForCover(offset: Double, oldCover: Double, newCover: Double, listHeight: Double,
                             contentHeight: Double, space: Double) -> Double {
    let highest = maxOffset(contentHeight: contentHeight, space: space,
                            viewport: viewport(listHeight: listHeight, cover: newCover))
    return min(highest, max(0, offset + (newCover - oldCover)))
  }

  static func reportDelay(now: Double, lastReport: Double?, throttleMs: Double) -> Double {
    guard let lastReport else { return 0 }
    return max(0, throttleMs - (now - lastReport))
  }
}
