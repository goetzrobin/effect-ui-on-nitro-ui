/**
 * Whether the conversation follows new content: keeps the newest message
 * in view as it grows.
 *
 * Nitro UI's list tells JavaScript nothing about scrolling: no offset, no
 * "at the end", no drag events. What it has is an anchor
 * (`setAnchorItemId`) that holds a row in place until a finger drags the
 * list, and then lets go. So the rule here is:
 *
 * - The list follows from the start, anchored at the newest message's
 *   bottom edge.
 * - A finger on the conversation stops following: it may be about to
 *   scroll, and the phone drops the anchor if it does. Nothing is anchored
 *   while the finger is down.
 * - Following starts again when the person sends a message or presses
 *   Latest. Each start is a new `turn`, so the anchor is sent again even
 *   when the newest message is the same one.
 *
 * Without scroll events, "at the end" means "has not touched the list
 * since following last started". A person who scrolls up and back down by
 * hand is not followed until they press Latest. Scroll events in Nitro
 * UI's list would let this read the real position.
 */
import type * as Nitro from '../../src/Nitro.ts'

export interface Follow {
  readonly isFollowing: boolean
  readonly isTouching: boolean
  /** Counts the times following started, so each start sets the anchor again. */
  readonly turn: number
}

export const initial: Follow = { isFollowing: true, isTouching: false, turn: 0 }

/** A finger came down on the conversation. */
export const touched = (follow: Follow): Follow => ({ ...follow, isFollowing: false, isTouching: true })

/** That finger lifted. Following stays off: the list may have scrolled. */
export const released = (follow: Follow): Follow => ({ ...follow, isTouching: false })

/** Sent a message, or pressed Latest. */
export const resumed = (follow: Follow): Follow => ({ isFollowing: true, isTouching: follow.isTouching, turn: follow.turn + 1 })

/** The anchor to give the list: the newest row's bottom edge, while following and not touched. */
export const anchorOf = (follow: Follow, newestId: string | undefined): Nitro.ListAnchor | undefined =>
  follow.isFollowing && !follow.isTouching && newestId !== undefined
    ? { id: newestId, alignment: 1, turn: follow.turn }
    : undefined
