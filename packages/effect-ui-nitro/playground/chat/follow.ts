/**
 * What the conversation's scrolling needs from the screen, and when the
 * Latest button shows.
 *
 * The scrolling itself is native (`nitro-chat-scroll`): the list opens at
 * its end; Send pins the person's message to the top with a smooth scroll
 * and leaves empty space under it for the reply; the reply grows into that
 * space and the list never follows it on its own. The phone reports whether
 * the end of the messages is in view.
 *
 * So the screen keeps three things:
 *
 * - `pin`: the message to put at the top, and a new `turn` for each Send,
 *   so a pin is sent again even for the same id.
 * - `jumps`: counts presses of Latest; each one scrolls to the end.
 * - `isAtBottom`: near enough to the end that Latest is hidden. Latest
 *   shows when it is false. The scroll Mount works it out from the phone's
 *   reports with `watched`, below.
 *
 * Latest is near the end, not at a line: it shows once the end of the
 * messages is more than `SHOW_BELOW` points under the view, and hides again
 * only within `HIDE_WITHIN`, so a list that moves back and forth between the
 * two does not make it flicker. The space left under a sent message counts
 * as the end: while it shows, the end of the messages is in view. After Send
 * or Latest the list is on its way to the end, so Latest stays hidden until
 * it gets there or a finger takes over.
 */
export interface Pin {
  readonly id: string
  /** The message's row in the list, for a list that cannot be asked by id. */
  readonly index: number
  readonly turn: number
}

export interface Follow {
  readonly pin: Pin | null
  readonly jumps: number
  readonly isAtBottom: boolean
}

export const initial: Follow = { pin: null, jumps: 0, isAtBottom: true }

/** The person sent the message with this id, at this row. The list goes to it, so Latest hides. */
export const sent = (follow: Follow, id: string, index: number): Follow => ({
  ...follow,
  pin: { id, index, turn: (follow.pin?.turn ?? 0) + 1 },
  isAtBottom: true,
})

/** The person pressed Latest. It hides as the list goes to the end. */
export const jumped = (follow: Follow): Follow => ({ ...follow, jumps: follow.jumps + 1, isAtBottom: true })

/** The phone reported where the list is. */
export const scrolled = (follow: Follow, isAtBottom: boolean): Follow =>
  isAtBottom === follow.isAtBottom ? follow : { ...follow, isAtBottom }

/** Latest shows when there are messages and their end is out of view. */
export const showsLatest = (follow: Follow, rowCount: number): boolean => rowCount > 0 && !follow.isAtBottom

/** Latest shows once the end of the messages is more than this many points under the view. */
export const SHOW_BELOW = 120
/** Latest hides again once the end is no more than this many points under the view. */
export const HIDE_WITHIN = 40

/** The parts of the phone's report that Latest goes by. */
export interface Where {
  readonly offset: number
  readonly contentHeight: number
  readonly viewportHeight: number
  readonly isDragging: boolean
}

/**
 * How far the end of the messages is under the view. Below 0 while the
 * space under a sent message shows: the space counts as the end.
 */
export const belowEnd = (where: Where): number => where.contentHeight - (where.offset + where.viewportHeight)

/** What the scroll Mount keeps between reports to decide on Latest. */
export interface Watch {
  readonly isAtBottom: boolean
  /**
   * After Send or Latest, the list is on its way to the end. It is there
   * once the content is taller than `after` (for Send, the new message is
   * in) and the end is within `HIDE_WITHIN`. Undefined when not on its way.
   */
  readonly heading: { readonly after: number } | undefined
}

export const watching: Watch = { isAtBottom: true, heading: undefined }

/**
 * Send (`grows`: a message is coming into the list, taller than
 * `contentHeight` now) or Latest: Latest hides, and stays hidden on the way.
 */
export const headed = (contentHeight: number, grows: boolean): Watch => ({
  isAtBottom: true,
  heading: { after: grows ? contentHeight : -1 },
})

/** A report from the phone: whether Latest is hidden now. */
export const watched = (watch: Watch, where: Where): Watch => {
  const below = belowEnd(where)
  if (watch.heading !== undefined && !where.isDragging) {
    const arrived = where.contentHeight > watch.heading.after && below <= HIDE_WITHIN
    return arrived ? watching : watch
  }
  const isAtBottom = below > SHOW_BELOW ? false : below <= HIDE_WITHIN ? true : watch.isAtBottom
  return isAtBottom === watch.isAtBottom && watch.heading === undefined ? watch : { isAtBottom, heading: undefined }
}

/** What changed between two sets of the mount's args: a new pin, a new jump, both or neither. */
export const commandsBetween = (
  before: Pick<Follow, 'pin' | 'jumps'>,
  after: Pick<Follow, 'pin' | 'jumps'>,
): { readonly pin: Pin | undefined; readonly jump: boolean } => ({
  pin: after.pin !== null && after.pin.turn !== before.pin?.turn ? after.pin : undefined,
  jump: after.jumps !== before.jumps,
})
