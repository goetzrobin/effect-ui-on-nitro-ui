/**
 * A ChatScroll module for tests in Node. It plays the Swift controller's
 * rule with the same sums (`../math`), on a list the test describes:
 *
 * - The rows are the list view's `snapshot` (the fake phone's list has
 *   one), or what `options.items` returns. Each row is `heightOf(id)` tall,
 *   80 points unless the test sets `heights`.
 * - The list is `listHeight` tall (600 unless given).
 * - Nothing moves by itself. The test calls `layout()` where the phone
 *   would lay the list out (after a snapshot, a row growing), and plays the
 *   person with `drag`, `endDrag` and `keyboard`.
 * - Animated scrolls land at once; `scrolls` keeps each one, and whether it
 *   was animated, so a test can tell a smooth scroll from a jump. With
 *   `holdsAnimatedScrolls`, an animated scroll is under way until `land()`,
 *   as on the phone, where reports come while it moves. A drag stops it.
 * - Reports go to `onChange` at once, on every `layout()`, `drag`,
 *   `endDrag`, `keyboard` and `scrollToBottom`; the throttle is the phone's
 *   business.
 */
import { bottomOffset, isAtBottom, maxOffset, offsetForCover, pinnedOffset, replySpace, viewportOf } from '../math'
import type { ChatScrollApi, ChatScrollOptions, ChatScrollState } from '../types'

export interface FakeChatScrollOptions<V> {
  /** The list's height in points. Default 600. */
  readonly listHeight?: number
  /** The rows in the list, top first. Default: the list view's `snapshot`. */
  readonly items?: (list: V) => ReadonlyArray<{ readonly id: string }>
  /** Whether it moves the composer for the keyboard. Default true, as on iOS. */
  readonly handlesKeyboard?: boolean
}

export interface FakeScroll {
  readonly to: number
  readonly animated: boolean
  readonly why: 'pin' | 'bottom'
}

const DEFAULT_HEIGHT = 80

export class FakeChatScroll<V extends object = object> implements ChatScrollApi<V> {
  readonly handlesKeyboard: boolean
  /** Row heights by id. A row not here is 80 points. */
  readonly heights = new Map<string, number>()
  readonly scrolls: Array<FakeScroll> = []
  readonly log: Array<string> = []
  listHeight: number
  offset = 0
  cover = 0
  space = 0
  isDragging = false
  isHoldingBottom = false
  /** The dock's move up for the keyboard, as the transform the phone would set. The lifted view moves with it. */
  dockLift = 0
  /** Animated scrolls wait for `land()`. Default false: they land at once. */
  holdsAnimatedScrolls = false
  /** Where an animated scroll under way will land. */
  inFlight: number | undefined
  list: V | undefined
  dock: V | undefined
  /** The view over the list that moves up with the dock (`lift`). */
  lifted: V | undefined
  pinned: { readonly id: string; readonly index: number } | undefined
  #options: ChatScrollOptions | undefined
  #onChange: ((state: ChatScrollState) => void) | undefined
  #waitingPin = false
  readonly #items: (list: V) => ReadonlyArray<{ readonly id: string }>

  constructor(options: FakeChatScrollOptions<V> = {}) {
    this.listHeight = options.listHeight ?? 600
    this.handlesKeyboard = options.handlesKeyboard ?? true
    this.#items = options.items ?? (list => (list as { snapshot?: ReadonlyArray<{ id: string }> }).snapshot ?? [])
  }

  get isAttached(): boolean {
    return this.list !== undefined
  }

  get viewport(): number {
    return viewportOf(this.listHeight, this.cover)
  }

  get contentHeight(): number {
    return this.#rows().reduce((sum, row) => sum + row.height, 0)
  }

  /** The list's bottom content inset: what the keyboard covers, and the space. */
  get bottomInset(): number {
    return this.cover + this.space
  }

  get state(): ChatScrollState {
    return {
      offset: this.offset,
      contentHeight: this.contentHeight,
      viewportHeight: this.viewport,
      space: this.space,
      cover: this.cover,
      isAtBottom: isAtBottom(this.offset, this.contentHeight, this.viewport, this.#options?.bottomTolerance ?? 0),
      isDragging: this.isDragging,
    }
  }

  /** The row's top and bottom in the content, if the list has it. */
  frameOf(id: string): { readonly top: number; readonly bottom: number } | undefined {
    return this.#rows().find(row => row.id === id)
  }

  attach(list: V, dock: V, options: ChatScrollOptions, onChange: (state: ChatScrollState) => void): void {
    this.detach()
    this.log.push('attach')
    this.list = list
    this.dock = dock
    this.#options = options
    this.#onChange = onChange
    this.isHoldingBottom = true
  }

  detach(): void {
    if (this.list === undefined) return
    this.log.push('detach')
    this.list = undefined
    this.dock = undefined
    this.lifted = undefined
    this.inFlight = undefined
    this.#onChange = undefined
    this.pinned = undefined
    this.space = 0
    this.dockLift = 0
  }

  pin(itemId: string, index: number): void {
    if (!this.isAttached) return
    this.log.push(`pin ${itemId}`)
    this.pinned = { id: itemId, index }
    this.isHoldingBottom = false
    this.#waitingPin = true
  }

  lift(view: V): void {
    if (!this.isAttached) return
    this.log.push('lift')
    this.lifted = view
  }

  scrollToBottom(animated: boolean): void {
    if (!this.isAttached) return
    this.isHoldingBottom = false
    this.#scrollTo(bottomOffset(this.contentHeight, this.viewport), animated, 'bottom')
    this.#report()
  }

  // THE PHONE'S SIDE

  /** The list laid out again: the space follows the rows, a waiting pin scrolls, a held bottom stays at the end. */
  layout(): void {
    if (!this.isAttached) return
    this.#updateSpace()
    if (this.#waitingPin && this.pinned !== undefined) {
      const frame = this.frameOf(this.pinned.id)
      if (frame !== undefined) {
        this.#waitingPin = false
        if (!this.isDragging) {
          const options = this.#options!
          this.#scrollTo(pinnedOffset(frame.top, frame.bottom, options.topGap, options.maxPinnedHeight), true, 'pin')
        }
      }
    }
    if (this.isHoldingBottom && !this.isDragging) this.offset = bottomOffset(this.contentHeight, this.viewport)
    this.#report()
  }

  /** The animated scroll under way lands. */
  land(): void {
    if (!this.isAttached || this.inFlight === undefined) return
    this.offset = this.inFlight
    this.inFlight = undefined
    this.#report()
  }

  /** A finger drags the list to `offset` (clamped as UIKit bounces back). A scroll under way stops. */
  drag(offset: number): void {
    if (!this.isAttached) return
    this.inFlight = undefined
    this.isDragging = true
    this.isHoldingBottom = false
    this.offset = Math.min(maxOffset(this.contentHeight, this.space, this.viewport), Math.max(0, offset))
    this.#report()
  }

  endDrag(): void {
    this.isDragging = false
    this.#report()
  }

  /** The keyboard moves so it covers `cover` points of the list. Dock, inset and offset move together. */
  keyboard(cover: number): void {
    if (!this.isAttached || !this.handlesKeyboard) return
    const old = this.cover
    this.cover = cover
    this.dockLift = cover
    this.#updateSpace()
    if (this.isHoldingBottom) this.offset = bottomOffset(this.contentHeight, this.viewport)
    else if (!this.isDragging)
      this.offset = offsetForCover({
        offset: this.offset,
        oldCover: old,
        newCover: cover,
        listHeight: this.listHeight,
        contentHeight: this.contentHeight,
        space: this.space,
      })
    this.#report()
  }

  #rows(): Array<{ readonly id: string; readonly top: number; readonly bottom: number; readonly height: number }> {
    if (this.list === undefined) return []
    let top = 0
    return this.#items(this.list).map(item => {
      const height = this.heights.get(item.id) ?? DEFAULT_HEIGHT
      const row = { id: item.id, top, bottom: top + height, height }
      top += height
      return row
    })
  }

  #updateSpace(): void {
    if (this.pinned === undefined) {
      this.space = 0
      return
    }
    const frame = this.frameOf(this.pinned.id)
    if (frame === undefined) return
    const options = this.#options!
    this.space = replySpace({
      viewport: this.viewport,
      contentHeight: this.contentHeight,
      pinTop: frame.top,
      pinBottom: frame.bottom,
      topGap: options.topGap,
      maxPinnedHeight: options.maxPinnedHeight,
    })
  }

  #scrollTo(to: number, animated: boolean, why: FakeScroll['why']): void {
    this.scrolls.push({ to, animated, why })
    this.log.push(`scroll ${why} to ${to}${animated ? ', animated' : ''}`)
    if (animated && this.holdsAnimatedScrolls) this.inFlight = to
    else this.offset = to
  }

  #report(): void {
    const onChange = this.#onChange
    if (onChange === undefined) return
    onChange(this.state)
  }
}
