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
 * - `isAtBottom`: as the phone last reported it. Latest shows when it is
 *   false.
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

/** The person sent the message with this id, at this row. */
export const sent = (follow: Follow, id: string, index: number): Follow => ({
  ...follow,
  pin: { id, index, turn: (follow.pin?.turn ?? 0) + 1 },
})

/** The person pressed Latest. */
export const jumped = (follow: Follow): Follow => ({ ...follow, jumps: follow.jumps + 1 })

/** The phone reported where the list is. */
export const scrolled = (follow: Follow, isAtBottom: boolean): Follow =>
  isAtBottom === follow.isAtBottom ? follow : { ...follow, isAtBottom }

/** Latest shows when there are messages and their end is out of view. */
export const showsLatest = (follow: Follow, rowCount: number): boolean => rowCount > 0 && !follow.isAtBottom

/** What changed between two sets of the mount's args: a new pin, a new jump, both or neither. */
export const commandsBetween = (
  before: Pick<Follow, 'pin' | 'jumps'>,
  after: Pick<Follow, 'pin' | 'jumps'>,
): { readonly pin: Pin | undefined; readonly jump: boolean } => ({
  pin: after.pin !== null && after.pin.turn !== before.pin?.turn ? after.pin : undefined,
  jump: after.jumps !== before.jumps,
})
