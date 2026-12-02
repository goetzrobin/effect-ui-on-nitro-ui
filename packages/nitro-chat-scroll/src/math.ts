/**
 * The arithmetic of a chat list, in plain functions. The Swift module
 * (`ios/ChatScrollMath.swift`) does the same sums, line for line, and the
 * fake plays them, so the tests here are the tests of the phone's rule.
 *
 * Words used:
 *
 * - `listHeight`: the list view's height.
 * - `cover`: how much of the list the keyboard and the composer riding on
 *   it hide, from the bottom.
 * - `viewport`: what is left to read, `listHeight - cover`.
 * - `contentHeight`: the messages, top to bottom, without the reply space.
 * - `space`: empty room after the messages, so a pinned message can sit at
 *   the top. On the phone it is part of the list's bottom content inset,
 *   with the cover.
 *
 *   ┌──────────── list ────────────┐  ← offset (top of what is seen)
 *   │ ▸ pinned message (top gap)   │
 *   │   reply so far …             │
 *   │                              │  ← end of the messages (contentHeight)
 *   │   space                      │
 *   ├──────────────────────────────┤  ← viewport ends: cover starts
 *   │   composer, keyboard (cover) │
 *   └──────────────────────────────┘
 */

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

export const viewportOf = (listHeight: number, cover: number): number => Math.max(0, listHeight - cover)

/** Where a pinned message shows from: its top, or for a tall one, only its last `maxPinnedHeight` points. */
export const shownTop = (pinTop: number, pinBottom: number, maxPinnedHeight: number): number =>
  Math.max(pinTop, pinBottom - maxPinnedHeight)

/** The offset that puts the pinned message `topGap` under the top of the list. */
export const pinnedOffset = (pinTop: number, pinBottom: number, topGap: number, maxPinnedHeight: number): number =>
  Math.max(0, shownTop(pinTop, pinBottom, maxPinnedHeight) - topGap)

/**
 * The empty space to leave after the messages so the pinned message can
 * sit at the top: what the viewport has left once the message and
 * everything after it (the reply so far) are drawn. 0 once they fill it.
 */
export const replySpace = (args: {
  readonly viewport: number
  readonly contentHeight: number
  readonly pinTop: number
  readonly pinBottom: number
  readonly topGap: number
  readonly maxPinnedHeight: number
}): number => {
  const below = args.contentHeight - shownTop(args.pinTop, args.pinBottom, args.maxPinnedHeight)
  return Math.max(0, args.viewport - args.topGap - below)
}

/** The furthest the list can scroll, with the space after the messages. */
export const maxOffset = (contentHeight: number, space: number, viewport: number): number =>
  Math.max(0, contentHeight + space - viewport)

/** The offset that puts the end of the messages at the bottom of the viewport. Never into the space. */
export const bottomOffset = (contentHeight: number, viewport: number): number => Math.max(0, contentHeight - viewport)

/** The end of the messages is in view, give or take `tolerance`. */
export const isAtBottom = (offset: number, contentHeight: number, viewport: number, tolerance: number): boolean =>
  offset + viewport >= contentHeight - tolerance

/**
 * How far the dock (the composer's container) moves up for the keyboard,
 * and so how much of the list it covers: from its own bottom, laid out
 * above the home indicator, up to the keyboard's top. 0 with the keyboard
 * down. Both are in the window's points.
 */
export const coverFor = (keyboardTop: number, dockBottom: number): number => Math.max(0, dockBottom - keyboardTop)

/**
 * The offset after the cover changes: the bottom of what the reader sees
 * stays on the same content, so what was at the bottom stays in view as the
 * keyboard opens. Clamped to where the list can scroll with the new cover
 * and space.
 */
export const offsetForCover = (args: {
  readonly offset: number
  readonly oldCover: number
  readonly newCover: number
  readonly listHeight: number
  readonly contentHeight: number
  readonly space: number
}): number =>
  clamp(
    args.offset + (args.newCover - args.oldCover),
    0,
    maxOffset(args.contentHeight, args.space, viewportOf(args.listHeight, args.newCover)),
  )

/** How long to wait before the next report, so reports come at most once per `throttleMs`. */
export const reportDelay = (now: number, lastReport: number | undefined, throttleMs: number): number =>
  lastReport === undefined ? 0 : Math.max(0, throttleMs - (now - lastReport))
