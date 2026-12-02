/**
 * The native chat view's scroll rules, as plain numbers. `ios/ChatScrollMath.swift`
 * holds the same functions with the same names; `test/sources.test.ts` checks
 * that the names and thresholds match. The fake chat view in effect-ui-nitro's
 * tests runs these to stand in for the list.
 *
 * Points, top-down, as UIScrollView measures them: `offset` is
 * `contentOffset.y`, the content starts at 0.
 */

/** The latest button shows once the latest content is more than this far below the visible bottom. */
export const LATEST_SHOW = 120
/** And hides again once it is closer than this. In between it keeps its state, so it does not flicker. */
export const LATEST_HIDE = 40

/**
 * How far the latest content is below what can be seen. The latest content
 * includes the reply room: while the room shows under a pinned message, the
 * list is at the latest even though its content ends higher up.
 *
 * It is the distance to the highest offset the list allows.
 */
export const distanceToLatest = (at: {
  readonly offset: number
  readonly contentHeight: number
  /** The bottom inset: what covers the list's bottom (composer, notice) plus the reply room. */
  readonly insetBottom: number
  readonly boundsHeight: number
}): number => Math.max(0, at.contentHeight + at.insetBottom - at.boundsHeight - at.offset)

/** Whether the latest button shows, from whether it showed before: shown past `LATEST_SHOW`, hidden within `LATEST_HIDE`. */
export const showsLatest = (at: { readonly shown: boolean; readonly distance: number; readonly isSendScrolling: boolean }): boolean => {
  // The sent message scrolls to the top: the button would flash while the list passes by.
  if (at.isSendScrolling) return false
  if (at.distance > LATEST_SHOW) return true
  if (at.distance < LATEST_HIDE) return false
  return at.shown
}

/**
 * The empty room under a pinned user message: what the viewport has left
 * after everything from the message's top to the end of the content. As the
 * reply below grows by some points, the room shrinks by exactly as many, so
 * the highest offset does not change and nothing on screen moves.
 */
export const replyRoom = (at: {
  /** The list's height less its top inset and what covers its bottom. */
  readonly viewport: number
  readonly contentHeight: number
  /** The pinned message's top, in content coordinates, from its laid-out frame. */
  readonly pinnedTop: number
}): number => Math.max(0, at.viewport - (at.contentHeight - at.pinnedTop))

/** The offset that puts the pinned message's top at the top of the viewport. */
export const pinnedOffset = (at: { readonly pinnedTop: number; readonly insetTop: number }): number => at.pinnedTop - at.insetTop
