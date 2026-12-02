/**
 * The shapes the ChatScroll module takes and gives. Plain types, so the
 * Effect service, the fake and the screen can use them without loading
 * nitro-core.
 *
 * All lengths are points. Offsets are the list's content offset: 0 shows
 * the top of the content.
 */

/** How the module places things. */
export interface ChatScrollOptions {
  /** Space between the top of the list and a pinned message. */
  topGap: number
  /**
   * A pinned message taller than this shows only its last part at the
   * top, so the reply has room under it.
   */
  maxPinnedHeight: number
  /** How near the end of the content counts as at the bottom. */
  bottomTolerance: number
  /** The least time between two scroll reports while the list moves, in ms. A change of `isAtBottom` is reported at once. */
  throttleMs: number
}

/** Where the list is, as the phone reports it. */
export interface ChatScrollState {
  /** The content offset. */
  offset: number
  /** How tall the messages are, without the space left for the reply. */
  contentHeight: number
  /** The height of the list the reader can see: the list less what the keyboard and composer cover. */
  viewportHeight: number
  /** The empty space under the last message, left for the reply. */
  space: number
  /** How much of the list the keyboard and the composer on it cover. 0 with the keyboard down. */
  cover: number
  /** The end of the messages is in view. */
  isAtBottom: boolean
  /** A finger is dragging the list. */
  isDragging: boolean
}

/**
 * The module as JavaScript sees it, for any view type `V`: the real one
 * takes Nitro UI views, the fake takes the fake phone's views.
 */
export interface ChatScrollApi<V = object> {
  /**
   * Whether the module moves the composer with the keyboard and pads the
   * list for it. False where it cannot (Android for now): the screen then
   * pads itself from the keyboard inset, as before.
   */
  readonly handlesKeyboard: boolean
  /** The list's position now. */
  readonly state: ChatScrollState
  /**
   * Takes over the list's scrolling and the composer's position.
   *
   * - `list` is a Nitro UI `ListView` (or any view with a scroll view in it).
   * - `dock` is the view at the bottom that holds the composer. The module
   *   moves it up with the keyboard, frame by frame, on the native side.
   * - The list opens at its end and stays there until a finger drags it,
   *   `pin` or `scrollToBottom`.
   * - `onChange` gets the position: at once when `isAtBottom` changes,
   *   else at most once per `throttleMs` while it moves, and once after it
   *   stops. Never inside a call to the module.
   *
   * A second `attach` lets go of the first.
   */
  attach(list: V, dock: V, options: ChatScrollOptions, onChange: (state: ChatScrollState) => void): void
  /**
   * A view over the list, such as the Latest button, that moves up with the
   * dock for the keyboard, by the same transform, so it stays over the
   * composer. Not in the dock, so it takes no room from the list and gets
   * touches where it is. Call after `attach`; `detach` lets go of it too.
   */
  lift(view: V): void
  /** Lets go of the list, the composer and the lifted view, and puts them back. */
  detach(): void
  /**
   * Scrolls the message with this id to the top of the list with a smooth
   * scroll, and leaves empty space under the messages so it can stay there
   * while the reply comes. The space shrinks as the reply grows and is gone
   * once the reply is taller than the list. A finger stops the scroll.
   *
   * The list may not have the message yet (its snapshot comes after this
   * JavaScript turn): the module waits for it. `index` is its row, used
   * when the list cannot be asked by id.
   */
  pin(itemId: string, index: number): void
  /** Scrolls so the end of the messages is at the bottom of what the reader sees. */
  scrollToBottom(animated: boolean): void
}

export const DEFAULT_OPTIONS: ChatScrollOptions = {
  topGap: 8,
  maxPinnedHeight: 120,
  bottomTolerance: 24,
  throttleMs: 100,
}
