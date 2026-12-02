/**
 * Fake Nitro UI views, recognisers, list and frame clock, for tests in Node.
 *
 * Every call the host makes on a native object is written to `log` as a
 * line such as `#4 Label.text = "Hi"` or `#2 View.insertBefore(#5, #4)`.
 * The fakes keep their own child lists, as UIKit does, so a test can read
 * the tree the phone would hold (`tree()`), not the one the host thinks it
 * built.
 *
 * The fakes are strict where the phone is: inserting before a view that is
 * not a child throws, a disposed recogniser throws when used again, and a
 * list asks for cells only after the JavaScript turn that applied the
 * snapshot (through the `queueMicrotask` it was made with).
 *
 * Animations run at once: `animateSpring(...).startAnimation()` calls the
 * changes straight away, and each view change made inside them is logged
 * with ` in spring`, as in `#4 View.setTranslation(0, 0, 0) in spring`.
 *
 * Time is fake too. `now()` only moves when a test calls `advance(ms)` or
 * `frame()`. `requestAnimationFrame` callbacks wait until `frame()`.
 *
 * The Fluid module is nitro-fluid's FakeFluid on the same clock: its
 * springs play out as time moves, and end on the `advance` or `frame` that
 * reaches their duration.
 */
import { FakeFluid } from 'nitro-fluid/testing'
import { distanceToLatest, pinnedOffset, replyRoom, showsLatest } from 'nitro-chat-view/scroll'
import { applyOps, type ChatAttachment, type ChatOp, readPickedAttachments, type WireBlock, type WireMessage } from 'nitro-chat-view/wire'

import type {
  AnimationCurve,
  Frame,
  FontWeight,
  ListItemDescriptor,
  ListenerSubscription,
  NAnimator,
  NCameraView,
  NChatView,
  NChatViewEvent,
  NContainerView,
  NContextMenuAction,
  NGestureRecognizer,
  NGlassView,
  NKeyboard,
  NLabel,
  NListView,
  NLongPressGestureRecognizer,
  NPanGestureRecognizer,
  NScrollView,
  NShaderView,
  NSheet,
  NSheetOptions,
  NTapGestureRecognizer,
  NTextInput,
  NView,
  Natives,
  ShaderName,
  ShaderSupport,
  Point,
  Point3D,
  TextAlignment,
  TextInputChange,
} from '../nitro/types.ts'
import { GestureState } from '../nitro/types.ts'
import { fakeLayout } from './FakeLayout.ts'

export type FakeKind =
  | 'View'
  | 'Label'
  | 'TextInput'
  | 'ScrollView'
  | 'ScrollViewContent'
  | 'ListView'
  | 'Cell'
  | 'GlassView'
  | 'ShaderView'
  | 'SheetView'
  | 'CameraView'
  | 'ChatView'

/** A phase target a shader view was given, and the fake clock's time then. */
export interface FakePhaseTarget {
  readonly target: number
  readonly seconds: number
  readonly at: number
}

/** A photo the fake camera hands out. */
export interface FakePhoto {
  readonly uri: string
  readonly width: number
  readonly height: number
}

type Renderer = (cellId: number, container: NView, itemId: string, index: number) => void

const show = (value: unknown): string => {
  if (value instanceof FakeView) return `#${value.id}`
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'function') return 'fn'
  if (value === undefined) return 'undefined'
  return JSON.stringify(value)
}

export class FakeView
  implements NContainerView, NLabel, NTextInput, NScrollView, NListView, NGlassView, NShaderView, NCameraView
{
  readonly layoutNodePtr: number
  readonly children: Array<FakeView> = []
  parent: FakeView | undefined
  recognizers: ReadonlyArray<FakeRecognizer> = []
  updates = 0
  backgroundColor: number | undefined
  hidden = false

  // Look. Plain fields: the host sets them as it would on the phone.
  clipsToBounds = false
  opacity = 1
  borderWidth: number | undefined
  cornerRadius = 0
  maskedCorners: Array<'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight'> = []
  cornerCurve: 'circular' | 'continuous' = 'circular'
  isUserInteractionEnabled = true
  translation: Point3D = { x: 0, y: 0, z: 0 }
  /** Every spring asked of this view, in order. */
  readonly springs: Array<FakeAnimator> = []
  /** Inside a running animation's changes. */
  private animating = false

  // Label, and a shader view's colour.
  private _color = 0x000000ff
  /** Every colour set on this view, in order: a shader view's uniforms should change only at phase boundaries. */
  readonly colorSets: Array<number> = []
  get color(): number {
    return this._color
  }
  set color(value: number) {
    this.colorSets.push(value)
    this._color = value
  }
  fontSize = 17
  fontWeight: FontWeight = 'regular'
  lineHeight: number | undefined
  textAlign: TextAlignment | undefined
  numberOfLines = 0
  ellipsizeMode: 'tail' | 'clip' = 'tail'

  // Text field.
  multiline = false
  placeholder: string | undefined
  isFocused = false
  readonly textListeners = new Set<(change: TextInputChange) => void>()
  readonly layoutListeners = new Set<() => void>()

  // Scroll view and list.
  showsVerticalScrollIndicator = true
  showsHorizontalScrollIndicator = true

  // Context menu: what the long press would show, and where a pick goes.
  menu: { readonly actions: ReadonlyArray<NContextMenuAction>; readonly onSelect: (id: string) => void } | undefined

  // Camera.
  position: 'front' | 'back' = 'back'
  isAvailable = false

  /** A size of its own, for a sheet's root view. Other views report the screen. */
  frame: Frame | undefined

  // Glass.
  effect: 'regular' | 'clear' = 'regular'
  interactive = false
  tintColor: number | undefined

  // Shader view. Every parameter is a plain field; phase targets are kept in order.
  shader: ShaderName = 'noise'
  backdrop = 0xffffffff
  intensity = 1
  count = 300
  dotSize = 0.012
  idle = false
  private _paused = false
  readonly phaseTargets: Array<FakePhaseTarget> = []
  /** Every `animate(...)` asked of this view, in order. */
  readonly animations: Array<FakeAnimator> = []
  scale: Point3D = { x: 1, y: 1, z: 1 }

  // List state.
  snapshot: ReadonlyArray<ListItemDescriptor> = []
  renderer: Renderer | undefined
  readonly cells = new Map<number, { readonly view: FakeView; itemId: string; version: number }>()
  /** The rows the list shows now: `first` to `first + visible - 1`. */
  first = 0
  visible = 6
  queueMicrotask: ((apply: () => void) => void) | undefined
  applies = 0

  private _text: string | undefined

  constructor(
    readonly phone: FakePhone,
    readonly kind: FakeKind,
    readonly id: number,
  ) {
    this.layoutNodePtr = fakeLayout().newHandle()
  }

  private note(line: string): void {
    this.phone.log.push(`#${this.id} ${this.kind}.${line}`)
  }

  get text(): string {
    return this._text ?? ''
  }
  set text(value: string | undefined) {
    this.note(`text = ${show(value)}`)
    this._text = value
  }

  setBackgroundColor(color?: number): void {
    this.note(`setBackgroundColor(${show(color)})`)
    this.backgroundColor = color
  }
  setBorderColor(color?: number): void {
    this.note(`setBorderColor(${show(color)})`)
  }
  setHidden(hidden: boolean): void {
    this.hidden = hidden
  }
  setTranslation(x: number, y: number, z: number): void {
    this.note(`setTranslation(${x}, ${y}, ${z})${this.animating ? ' in spring' : ''}`)
    this.translation = { x, y, z }
  }
  animateSpring(duration: number, dampingRatio: number, animations: () => void): NAnimator {
    this.note(`animateSpring(${duration}, ${dampingRatio})`)
    const animator = new FakeAnimator(duration, dampingRatio, () => {
      this.animating = true
      try {
        animations()
      } finally {
        this.animating = false
      }
    }, line => this.note(line))
    this.springs.push(animator)
    return animator
  }
  animate(duration: number, curve: AnimationCurve, animations: () => void): NAnimator {
    this.note(`animate(${duration}, ${curve})`)
    const animator = new FakeAnimator(duration, Number.NaN, animations, line => this.note(line))
    this.animations.push(animator)
    return animator
  }
  setScale(x: number, y: number, z: number): void {
    this.note(`setScale(${x}, ${y}, ${z})`)
    this.scale = { x, y, z }
  }
  get paused(): boolean {
    return this._paused
  }
  set paused(value: boolean) {
    this.note(`paused = ${value}`)
    this._paused = value
  }
  setPhaseTarget(target: number, seconds: number): void {
    this.note(`setPhaseTarget(${target}, ${seconds})`)
    this.phaseTargets.push({ target, seconds, at: this.phone.now() })
  }
  setRotation(degrees: number): void {
    this.note(`setRotation(${degrees})`)
  }
  setBackgroundGradient(): void {
    this.note('setBackgroundGradient(...)')
  }
  setBoxShadows(): void {
    this.note('setBoxShadows(...)')
  }
  getFrame(): Frame {
    return this.frame ?? this.phone.screen
  }

  takePhoto(): Promise<FakePhoto> {
    this.note('takePhoto()')
    const photo = this.phone.photos.shift()
    if (!this.isAvailable) return Promise.reject(new Error('This device has no camera.'))
    if (photo === undefined) return Promise.reject(new Error('The fake camera has no photo to give.'))
    return Promise.resolve(photo)
  }

  private take(child: FakeView): void {
    if (child.parent !== undefined) {
      const siblings = child.parent.children
      siblings.splice(siblings.indexOf(child), 1)
      child.parent = undefined
    }
  }
  appendChild(child: NView): void {
    const view = child as FakeView
    this.note(`appendChild(#${view.id})`)
    this.take(view)
    this.children.push(view)
    view.parent = this
  }
  insertBefore(child: NView, beforeChild: NView): void {
    const view = child as FakeView
    const before = beforeChild as FakeView
    this.note(`insertBefore(#${view.id}, #${before.id})`)
    if (before.parent !== this) throw new Error(`#${before.id} is not a child of #${this.id}`)
    this.take(view)
    this.children.splice(this.children.indexOf(before), 0, view)
    view.parent = this
  }
  removeChild(child: NView): void {
    const view = child as FakeView
    this.note(`removeChild(#${view.id})`)
    if (view.parent !== this) throw new Error(`#${view.id} is not a child of #${this.id}`)
    this.take(view)
  }
  afterUpdate(): void {
    this.updates++
  }
  setGestureRecognizers(recognizers?: Array<NGestureRecognizer>): void {
    const list = (recognizers ?? []) as Array<FakeRecognizer>
    for (const each of list) each.check()
    this.note(`setGestureRecognizers([${list.map(each => each.kind).join(', ')}])`)
    this.recognizers = list
  }

  // Text field.
  setText(text: string): void {
    this.note(`setText(${show(text)})`)
    this._text = text
  }
  focus(): boolean {
    this.isFocused = true
    return true
  }
  blur(): boolean {
    this.isFocused = false
    return true
  }
  addOnTextChangedListener(listener: (change: TextInputChange) => void): ListenerSubscription {
    this.textListeners.add(listener)
    return { remove: () => void this.textListeners.delete(listener) }
  }
  addOnLayoutInvalidatedListener(listener: () => void): ListenerSubscription {
    this.layoutListeners.add(listener)
    return { remove: () => void this.layoutListeners.delete(listener) }
  }

  // List.
  setHorizontal(horizontal: boolean): void {
    this.note(`setHorizontal(${horizontal})`)
  }
  setEstimatedItemSize(size: number | undefined): void {
    this.note(`setEstimatedItemSize(${show(size)})`)
  }
  /** The last anchor the host set, as `id@alignment`, or undefined. */
  anchor: string | undefined
  setAnchorItemId(id: string | undefined, alignment?: number): void {
    this.note(`setAnchorItemId(${show(id)}, ${show(alignment)})`)
    this.anchor = id === undefined ? undefined : `${id}@${alignment ?? 0}`
  }
  /** A finger drags the list: the phone forgets its anchor, as UIKit's list does. */
  drag(): void {
    this.anchor = undefined
  }
  applySnapshot(items: Array<ListItemDescriptor>, animated: boolean, renderer: Renderer, onApplied: () => void): void {
    this.note(`applySnapshot(${items.length} items, ${animated})`)
    const queue = this.queueMicrotask
    if (queue === undefined) throw new Error('A list made without queueMicrotask')
    this.snapshot = items.map(item => ({ ...item }))
    this.renderer = renderer
    // As on iOS: the snapshot is applied after the current JavaScript turn.
    queue(() => {
      this.applies++
      this.bindVisible()
      onApplied()
    })
  }
  clearDataSource(): void {
    this.note('clearDataSource()')
    this.renderer = undefined
  }

  /**
   * Gives every visible row a cell, and asks for the row's content when the
   * cell shows a different item or a newer version of it. Cells are reused
   * by position, the way a collection view recycles them.
   */
  bindVisible(): void {
    const renderer = this.renderer
    if (renderer === undefined) return
    const last = Math.min(this.snapshot.length, this.first + this.visible)
    for (let index = this.first; index < last; index++) {
      const item = this.snapshot[index]!
      const cellId = index % this.visible
      let cell = this.cells.get(cellId)
      if (cell === undefined) {
        const view = this.phone.make('Cell')
        cell = { view, itemId: '', version: -1 }
        this.cells.set(cellId, cell)
      }
      if (cell.itemId === item.id && cell.version === item.version) continue
      cell.itemId = item.id
      cell.version = item.version
      this.phone.log.push(`#${this.id} ListView renders cell ${cellId} for ${item.id} at ${index}`)
      renderer(cellId, cell.view, item.id, index)
    }
  }

  /** The finger scrolls the list so row `first` is at the top. Cells are asked for at once, as UIKit does. */
  scrollTo(first: number): void {
    this.first = first
    this.bindVisible()
  }

  /** The cell views on screen, top to bottom. */
  visibleCells(): Array<FakeView> {
    const out: Array<FakeView> = []
    const last = Math.min(this.snapshot.length, this.first + this.visible)
    for (let index = this.first; index < last; index++) {
      const cell = this.cells.get(index % this.visible)
      if (cell !== undefined) out.push(cell.view)
    }
    return out
  }

  /** The text field's text changes, as when the user types. */
  type(text: string): void {
    this._text = text
    for (const listener of [...this.textListeners]) listener({ text })
  }

  /** Every label's text inside this view, in order. */
  allText(): Array<string> {
    const own = this.kind === 'Label' && this._text !== undefined ? [this._text] : []
    return [...own, ...this.children.flatMap(child => child.allText())]
  }
}

/** A spring. `startAnimation()` makes its changes at once. */
/** A call the host made on a chat view, as the wire's ops and the two calls that are not about messages. */
export type FakeChatCall =
  | ChatOp
  | { readonly op: 'setComposerText'; readonly text: string }
  | { readonly op: 'setComposerAttachments'; readonly json: string }
  | { readonly op: 'scrollToLatest' }

/** One measure of the fake chat list, after a call changed it. */
export interface FakeChatFrame {
  readonly offset: number
  readonly contentHeight: number
  readonly room: number
  /** The pinned message's top in content coordinates, while one is pinned. */
  readonly pinnedTop: number | undefined
  readonly heights: Readonly<Record<string, number>>
}

const linesOf = (blocks: ReadonlyArray<WireBlock>): number =>
  blocks.reduce((sum, block) => {
    switch (block.k) {
      case 'p':
      case 'h':
        return sum + Math.max(1, Math.ceil(block.runs.map(run => run.t).join('').length / 36))
      case 'list':
        return sum + block.items.reduce((inner, item) => inner + linesOf(item), 0)
      case 'quote':
        return sum + linesOf(block.blocks)
      case 'code':
        return sum + block.code.split('\n').length + 1
      case 'rule':
        return sum + 1
    }
  }, 0)

/**
 * The native list's scrolling on the fake phone: the same rules as
 * `ios/ChatSurface.swift`, through nitro-chat-view's `scroll` math, over
 * made-up heights (22 points a line of 36 characters, a row of attachments
 * 110, an action row 32 under a finished reply). The phone is 800 points
 * tall, 8 on top, 100 covered by the composer.
 */
export class FakeChatGeometry {
  readonly boundsHeight = 800
  readonly insetTop = 8
  readonly cover = 100
  offset = 0
  room = 0
  latestShown = false
  isSendScrolling = false
  isHoldingPin = false
  pinnedId: string | undefined
  readonly frames: Array<FakeChatFrame> = []
  private messages: ReadonlyArray<WireMessage> = []
  private animatingTo: number | undefined
  private tops = new Map<string, number>()
  private contentHeight = 0

  static heightOf(message: WireMessage): number {
    if (message.status === 'waiting') return 40
    const attachments = message.att === undefined || message.att.length === 0 ? 0 : 110 * Math.ceil(message.att.length / 3)
    const actions = message.role === 'assistant' && message.status === 'done' ? 32 : 0
    return 12 + 22 * linesOf(message.blocks) + attachments + actions
  }

  /** After a call: a new user message on a list that had messages is pinned, as the native view does. */
  changed(op: ChatOp['op'], before: ReadonlyArray<WireMessage>, after: ReadonlyArray<WireMessage>): void {
    this.messages = after
    const isFirst = before.length === 0 && after.length > 0
    const known = new Set(before.map(message => message.id))
    const newUser = op === 'setMessages' && before.length > 0 ? after.findLast(message => message.role === 'user' && !known.has(message.id)) : undefined
    if (this.pinnedId !== undefined && !after.some(message => message.id === this.pinnedId)) this.pinnedId = undefined
    this.layout()
    if (isFirst) this.offset = this.clamp(Number.POSITIVE_INFINITY)
    if (newUser !== undefined) this.pin(newUser.id)
    this.measure()
  }

  /** Where a message's top is on screen, in points from the list's top. */
  screenTopOf(id: string): number | undefined {
    const top = this.tops.get(id)
    return top === undefined ? undefined : top - this.offset
  }

  /** The send animation lands. */
  finishScrollAnimation(): void {
    if (this.animatingTo !== undefined) this.offset = this.animatingTo
    this.animatingTo = undefined
    this.isSendScrolling = false
    this.measure()
  }

  /** A finger scrolls the list by `dy` points (down the content for positive). */
  drag(dy: number): void {
    this.isHoldingPin = false
    this.isSendScrolling = false
    this.animatingTo = undefined
    this.offset = this.clamp(this.offset + dy)
    this.measure()
  }

  toLatest(): void {
    this.isHoldingPin = false
    this.offset = this.clamp(Number.POSITIVE_INFINITY)
    this.measure()
  }

  private pin(id: string): void {
    this.pinnedId = id
    this.isHoldingPin = true
    this.layout()
    const top = this.tops.get(id)
    if (top === undefined) return
    const target = this.clamp(pinnedOffset({ pinnedTop: top, insetTop: this.insetTop }))
    if (Math.abs(target - this.offset) <= 0.5) return
    this.isSendScrolling = true
    this.animatingTo = target
  }

  private layout(): void {
    let y = 0
    this.tops = new Map()
    const heights: Record<string, number> = {}
    for (const message of this.messages) {
      this.tops.set(message.id, y)
      heights[message.id] = FakeChatGeometry.heightOf(message)
      y += heights[message.id]!
    }
    this.contentHeight = y
    const pinnedTop = this.pinnedId === undefined ? undefined : this.tops.get(this.pinnedId)
    const viewport = this.boundsHeight - this.insetTop - this.cover
    this.room = pinnedTop === undefined ? 0 : replyRoom({ viewport, contentHeight: y, pinnedTop })
    this.heights = heights
  }

  private heights: Record<string, number> = {}

  private measure(): void {
    this.layout()
    const pinnedTop = this.pinnedId === undefined ? undefined : this.tops.get(this.pinnedId)
    if (this.isHoldingPin && !this.isSendScrolling && this.room > 0 && pinnedTop !== undefined) {
      this.offset = this.clamp(pinnedOffset({ pinnedTop, insetTop: this.insetTop }))
    } else {
      this.offset = this.clamp(this.offset)
    }
    const distance = distanceToLatest({
      offset: this.offset,
      contentHeight: this.contentHeight,
      insetBottom: this.cover + this.room,
      boundsHeight: this.boundsHeight,
    })
    this.latestShown = showsLatest({ shown: this.latestShown, distance, isSendScrolling: this.isSendScrolling })
    this.frames.push({ offset: this.offset, contentHeight: this.contentHeight, room: this.room, pinnedTop, heights: this.heights })
  }

  private clamp(y: number): number {
    const low = -this.insetTop
    const high = Math.max(low, this.contentHeight + this.cover + this.room - this.boundsHeight)
    return Math.min(high, Math.max(low, y))
  }
}

/**
 * `nitro-chat-view`'s view on the fake phone. It records every call, keeps
 * the messages the native view would show (with the wire's own `applyOps`),
 * and lets a test act as the person: type, press Send, Mic, Attach, pick
 * from a message's menu, tap a link, scroll away.
 */
export class FakeChatView extends FakeView implements NChatView {
  override placeholder = 'Message'
  showsMic = true
  showsAttach = true
  isStreaming = false
  notice = ''
  /** What the composer shows. */
  composerText = ''
  /** The attachments over the composer's field. */
  composerAttachments: ReadonlyArray<ChatAttachment> = []
  readonly calls: Array<FakeChatCall> = []
  /** The messages the native view would show now. */
  shown: ReadonlyArray<WireMessage> = []
  /** The list's scrolling, by the native view's rules. */
  readonly scroll = new FakeChatGeometry()
  private listener: ((event: NChatViewEvent) => void) | undefined

  private apply(op: ChatOp): void {
    this.calls.push(op)
    const before = this.shown
    this.shown = applyOps(this.shown, [op])
    this.scroll.changed(op.op, before, this.shown)
  }

  setMessages(json: string): void {
    this.apply({ op: 'setMessages', json })
  }
  setMessage(id: string, json: string): void {
    this.apply({ op: 'setMessage', id, json })
  }
  appendToMessage(id: string, json: string): void {
    this.apply({ op: 'appendToMessage', id, json })
  }
  setComposerText(text: string): void {
    this.calls.push({ op: 'setComposerText', text })
    this.composerText = text
  }
  setComposerAttachments(json: string): void {
    this.calls.push({ op: 'setComposerAttachments', json })
    this.composerAttachments = readPickedAttachments(json)
  }
  scrollToLatest(): void {
    this.calls.push({ op: 'scrollToLatest' })
    this.scroll.toLatest()
  }
  setOnEvent(listener: (event: NChatViewEvent) => void): void {
    this.listener = listener
  }

  /** Whether the host listens to this view's events. */
  get isListened(): boolean {
    return this.listener !== undefined
  }

  /** The view sends an event, as the native side would. */
  emit(kind: NChatViewEvent['kind'], fields: Partial<Omit<NChatViewEvent, 'kind'>> = {}): void {
    if (this.listener === undefined) throw new Error(`#${this.id} ChatView has no event listener`)
    this.listener({ kind, text: '', id: '', action: '', url: '', isAtBottom: false, ...fields })
  }

  /** The person types: the composer shows the text, and the view sends changeText. */
  typeText(text: string): void {
    this.composerText = text
    this.emit('changeText', { text })
  }

  /** The person presses Send (or Stop, while streaming), as the native composer does. */
  pressSend(): void {
    if (this.isStreaming) this.emit('stopPressed')
    else this.emit('send', { text: this.composerText })
  }

  /** A button in a reply's action row, or an item in a user message's menu. */
  messageAction(id: string, action: 'copy' | 'retry' | 'good' | 'bad' | 'share' | 'edit' | 'reply'): void {
    this.emit('contextAction', { id, action })
  }

  /** The person selects `text` in message `id` and picks "Ask Sam about this". */
  askAbout(id: string, text: string): void {
    this.emit('askAbout', { id, text })
  }

  /** Files in the attach menu. */
  pressAttachFiles(): void {
    this.emit('attachPressed', { action: 'files' })
  }

  /** Photos or a camera picture were picked natively: they come as wire attachments in JSON. */
  pickPhotos(photos: ReadonlyArray<{ readonly name: string; readonly size: number; readonly width: number; readonly height: number }>): void {
    const json = JSON.stringify(
      photos.map((photo, index) => ({
        id: `photo-${this.picks}-${index}`,
        kind: 'image',
        name: photo.name,
        size: photo.size,
        uri: `file:///tmp/NitroChatAttachments/${photo.name}`,
        w: photo.width,
        h: photo.height,
      })),
    )
    this.picks++
    this.emit('attachmentsPicked', { text: json })
  }
  private picks = 0

  /** The remove button on a composer attachment. */
  removeAttachment(id: string): void {
    this.emit('attachmentRemoved', { id })
  }
}

export class FakeAnimator implements NAnimator {
  state: 'ready' | 'started' | 'stopped' = 'ready'
  constructor(
    readonly duration: number,
    readonly dampingRatio: number,
    private readonly changes: () => void,
    private readonly note: (line: string) => void,
  ) {}
  startAnimation(): void {
    this.note('startAnimation()')
    this.state = 'started'
    this.changes()
  }
  pauseAnimation(): void {
    this.note('pauseAnimation()')
  }
  stopAnimation(withoutFinishing?: boolean): void {
    this.note(`stopAnimation(${withoutFinishing === true})`)
    this.state = 'stopped'
  }
}

export type FakeRecognizer = FakeTap | FakeLongPress | FakePan

abstract class FakeGesture implements NGestureRecognizer {
  isEnabled = true
  state: number = GestureState.Possible
  disposed = false
  abstract readonly kind: string
  check(): void {
    if (this.disposed) throw new Error(`A disposed ${this.kind} recogniser was used again`)
  }
  dispose(): void {
    this.disposed = true
  }
}

export class FakeTap extends FakeGesture implements NTapGestureRecognizer {
  readonly kind = 'Tap'
  numberOfTapsRequired = 1
  onTap?: ((recognizer: NTapGestureRecognizer, view: NView) => void) | undefined
}

export class FakeLongPress extends FakeGesture implements NLongPressGestureRecognizer {
  readonly kind = 'LongPress'
  minimumPressDuration = 0.5
  onLongPress?: ((recognizer: NLongPressGestureRecognizer, view: NView) => void) | undefined
}

export class FakePan extends FakeGesture implements NPanGestureRecognizer {
  readonly kind = 'Pan'
  at: Point = { x: 0, y: 0 }
  speed: Point = { x: 0, y: 0 }
  onPan?: ((recognizer: NPanGestureRecognizer, view: NView) => void) | undefined
  translation(): Point {
    return this.at
  }
  velocity(): Point {
    return this.speed
  }
}

/**
 * A sheet on the fake phone. `present` opens it at once and sizes its view
 * to the opening height (`large` and `medium` are the screen and half of it).
 * `swipeDown()` is the person closing it.
 */
export class FakeSheet implements NSheet {
  state: 'closed' | 'open' = 'closed'
  options: NSheetOptions | undefined
  presents = 0
  dismissals = 0
  private onDismiss: (() => void) | undefined
  private readonly sizeListeners = new Set<() => void>()

  constructor(
    private readonly phone: FakePhone,
    readonly view: FakeView,
  ) {}

  present(options: NSheetOptions, onDismiss: () => void): void {
    if (this.state === 'open') throw new Error('The sheet is already open.')
    this.phone.log.push(`#${this.view.id} Sheet.present(${show(options)})`)
    this.state = 'open'
    this.presents++
    this.options = options
    this.onDismiss = onDismiss
    const detent = options.detents[options.initialDetentIndex ?? 0]
    this.resize(this.heightOf(detent))
  }

  update(options: NSheetOptions): void {
    this.phone.log.push(`#${this.view.id} Sheet.update(${show(options)})`)
    this.options = options
  }

  dismiss(animated: boolean): void {
    this.phone.log.push(`#${this.view.id} Sheet.dismiss(${animated})`)
    if (this.state === 'closed') return
    this.state = 'closed'
    this.dismissals++
    this.onDismiss = undefined
  }

  addOnSizeChangedListener(listener: () => void): ListenerSubscription {
    this.sizeListeners.add(listener)
    return { remove: () => void this.sizeListeners.delete(listener) }
  }

  /** The person swipes the sheet away. */
  swipeDown(): void {
    if (this.state !== 'open') throw new Error('The sheet is not open.')
    if (this.options?.dismissible === false) throw new Error('This sheet cannot be swiped away.')
    this.state = 'closed'
    const onDismiss = this.onDismiss
    this.onDismiss = undefined
    onDismiss?.()
  }

  /** The sheet's view changes height, as when the person drags it to another detent. */
  resize(height: number): void {
    this.view.frame = { x: 0, y: 0, width: this.phone.screen.width, height }
    for (const listener of [...this.sizeListeners]) listener()
  }

  private heightOf(detent: NSheetOptions['detents'][number] | undefined): number {
    const screen = this.phone.screen.height
    if (detent === undefined || detent.kind === 'large') return screen
    if (detent.kind === 'medium') return Math.round(screen / 2)
    return Math.min(detent.height ?? 0, screen)
  }
}

export interface FakePhone extends Natives {
  readonly log: Array<string>
  readonly screen: Frame
  readonly views: Array<FakeView>
  readonly make: (kind: FakeKind) => FakeView
  /** The window's own view, which the host mounts in. */
  readonly root: FakeView
  /** Moves the clock without a frame. */
  readonly advance: (ms: number) => void
  /** One frame: the clock moves `ms` (default 16) and waiting frame callbacks run. Returns how many ran. */
  readonly frame: (ms?: number) => number
  readonly pendingFrames: () => number
  readonly tap: (view: FakeView) => void
  /** A finger down (`pressIn`), then up inside (`press`) or after sliding off (`cancel`). */
  readonly touch: (view: FakeView, phase: 'down' | 'up' | 'cancel') => void
  /** A finger drags: `at` is how far it moved since `began`, `speed` in points per second. */
  readonly pan: (view: FakeView, phase: 'began' | 'changed' | 'ended', at: Point, speed?: Point) => void
  /** A finger rests on the view until its long press fires. */
  readonly hold: (view: FakeView) => void
  /** Every recogniser made so far, live or disposed. */
  readonly recognizers: Array<FakeRecognizer>
  /** Every sheet made so far, open or not. */
  readonly sheets: Array<FakeSheet>
  /** Photos `takePhoto()` hands out, first first. */
  readonly photos: Array<FakePhoto>
  /** The person long-presses the view and picks the action with this id. */
  readonly chooseContextAction: (view: FakeView, id: string) => void
  /** The Fluid module, unless the phone was made with `fluid: false`. */
  readonly fluid: FakeFluid<NView> | undefined
  /** The keyboard: move it with `setInset`. */
  readonly keyboard: NKeyboard & { readonly setInset: (inset: number) => void; dismissed: number }
  /** Links the app asked to open, in order. */
  readonly opened: Array<string>
}

export type FakePhoneOptions = Readonly<{
  glass?: boolean
  /** How the phone draws shaders. Default `gpu`; `none` means the app has no shader view. */
  shader?: ShaderSupport
  /** Whether `nitro-system` is in the app: sheets, context menus and the camera view. Default true. */
  system?: boolean
  /** Whether the camera view has a camera behind it. Default false, as on the simulator. */
  camera?: boolean
  /** Whether the app has nitro-chat-view's view. Default true. */
  chat?: boolean
  /** Whether the app has nitro-fluid's module. Default true. */
  fluid?: boolean
  width?: number
  height?: number
  /** Milliseconds the clock moves on each `now()`, so timed work in a test takes time. Default 0. */
  msPerNow?: number
  /** How `queueMicrotask` is done. Default: the real one. */
  queueMicrotask?: (run: () => void) => void
}>

export const makeFakePhone = (options: FakePhoneOptions = {}): FakePhone => {
  let ids = 0
  let clock = 0
  let frames: Array<{ id: number; callback: (time: number) => void }> = []
  let frameIds = 0
  const views: Array<FakeView> = []
  const recognizers: Array<FakeRecognizer> = []
  const queue = options.queueMicrotask ?? ((run: () => void) => queueMicrotask(run))
  const phone = {
    log: [] as Array<string>,
    screen: { x: 0, y: 0, width: options.width ?? 390, height: options.height ?? 844 },
    views,
    recognizers,
    sheets: [] as Array<FakeSheet>,
    photos: [] as Array<FakePhoto>,
    make: (kind: FakeKind): FakeView => {
      const view = kind === 'ChatView' ? new FakeChatView(phone as FakePhone, kind, ++ids) : new FakeView(phone as FakePhone, kind, ++ids)
      views.push(view)
      phone.log.push(`#${view.id} ${kind} created`)
      return view
    },
  } as unknown as FakePhone & { make: (kind: FakeKind) => FakeView }
  const gesture = <G extends FakeRecognizer>(made: G): G => {
    recognizers.push(made)
    return made
  }
  const recognizerOf = <K extends FakeRecognizer['kind']>(view: FakeView, kind: K, isHold = false) => {
    const found = view.recognizers.find(
      each => each.kind === kind && (kind !== 'LongPress' || ((each as FakeLongPress).minimumPressDuration > 0) === isHold),
    )
    if (found === undefined) throw new Error(`#${view.id} has no ${isHold ? 'held ' : ''}${kind} recogniser`)
    found.check()
    return found as Extract<FakeRecognizer, { kind: K }>
  }
  const keyListeners = new Set<(inset: number) => void>()
  let inset = 0
  const keyboard = {
    dismissed: 0,
    get inset() {
      return inset
    },
    onInsetChanged: (listener: (inset: number) => void) => {
      keyListeners.add(listener)
      return { remove: () => void keyListeners.delete(listener) }
    },
    setInset: (next: number) => {
      inset = next
      for (const listener of [...keyListeners]) listener(next)
    },
    dismiss: () => {
      keyboard.dismissed++
      keyboard.setInset(0)
    },
  }
  const opened: Array<string> = []
  Object.assign(phone, {
    root: phone.make('View'),
    keyboard,
    opened,
    openURL: (url: string) => {
      opened.push(url)
    },
    createView: () => phone.make('View'),
    createLabel: () => phone.make('Label'),
    createTextInput: (multiline: boolean) => {
      const view = phone.make('TextInput')
      view.multiline = multiline
      return view
    },
    createScrollView: () => phone.make('ScrollView'),
    createScrollViewContent: () => phone.make('ScrollViewContent'),
    createListView: (queueMicrotask: (apply: () => void) => void) => {
      const view = phone.make('ListView')
      view.queueMicrotask = queueMicrotask
      return view
    },
    createGlassView: () => (options.glass === false ? undefined : phone.make('GlassView')),
    glassSupported: options.glass !== false,
    createShaderView: () => ((options.shader ?? 'gpu') === 'none' ? undefined : phone.make('ShaderView')),
    shaderSupport: options.shader ?? 'gpu',
    createChatView: () => (options.chat === false ? undefined : (phone.make('ChatView') as FakeChatView)),
    createSheet: () => {
      if (options.system === false) return undefined
      const sheet = new FakeSheet(phone, phone.make('SheetView'))
      phone.sheets.push(sheet)
      return sheet
    },
    attachContextMenu: (view: NView, actions: Array<NContextMenuAction>, onSelect: (id: string) => void) => {
      if (options.system === false) return undefined
      const target = view as FakeView
      const menu = { actions: [...actions], onSelect }
      phone.log.push(`#${target.id} contextMenu(${actions.map(each => each.id).join(', ')})`)
      target.menu = menu
      return {
        remove: () => {
          if (target.menu === menu) target.menu = undefined
        },
      }
    },
    createCameraView: () => {
      if (options.system === false) return undefined
      const view = phone.make('CameraView')
      view.isAvailable = options.camera === true
      return view
    },
    chooseContextAction: (view: FakeView, id: string) => {
      const menu = view.menu
      if (menu === undefined) throw new Error(`#${view.id} has no context menu`)
      if (!menu.actions.some(each => each.id === id)) throw new Error(`#${view.id}'s menu has no action ${id}`)
      menu.onSelect(id)
    },
    createTap: () => gesture(new FakeTap()),
    createLongPress: () => gesture(new FakeLongPress()),
    createPan: () => gesture(new FakePan()),
    fluid: options.fluid === false ? undefined : new FakeFluid<NView>({ now: () => clock }),
    get layout() {
      return (globalThis as unknown as { nitroLayout: Natives['layout'] }).nitroLayout
    },
    now: () => {
      clock += options.msPerNow ?? 0
      return clock
    },
    requestAnimationFrame: (callback: (time: number) => void) => {
      const id = ++frameIds
      frames.push({ id, callback })
      return id
    },
    cancelAnimationFrame: (id: number) => {
      frames = frames.filter(each => each.id !== id)
    },
    queueMicrotask: queue,
    advance: (ms: number) => {
      clock += ms
      phone.fluid?.tick()
    },
    frame: (ms = 16) => {
      clock += ms
      phone.fluid?.tick()
      const due = frames
      frames = []
      for (const each of due) each.callback(clock)
      return due.length
    },
    pendingFrames: () => frames.length,
    tap: (view: FakeView) => {
      const tap = recognizerOf(view, 'Tap')
      tap.state = GestureState.Ended
      tap.onTap?.(tap, view)
      tap.state = GestureState.Possible
    },
    touch: (view: FakeView, phase: 'down' | 'up' | 'cancel') => {
      const press = recognizerOf(view, 'LongPress')
      press.state = phase === 'down' ? GestureState.Began : phase === 'up' ? GestureState.Ended : GestureState.Cancelled
      press.onLongPress?.(press, view)
      if (phase !== 'down') press.state = GestureState.Possible
    },
    hold: (view: FakeView) => {
      const press = recognizerOf(view, 'LongPress', true)
      press.state = GestureState.Began
      press.onLongPress?.(press, view)
      press.state = GestureState.Ended
      press.onLongPress?.(press, view)
      press.state = GestureState.Possible
    },
    pan: (view: FakeView, phase: 'began' | 'changed' | 'ended', at: Point, speed: Point = { x: 0, y: 0 }) => {
      const pan = recognizerOf(view, 'Pan')
      pan.at = at
      pan.speed = speed
      pan.state = phase === 'began' ? GestureState.Began : phase === 'changed' ? GestureState.Changed : GestureState.Ended
      pan.onPan?.(pan, view)
      if (phase === 'ended') pan.state = GestureState.Possible
    },
  })
  return phone
}

/** The tree the phone holds under `view`, one line per view, for a snapshot in a test. */
export const tree = (view: FakeView, depth = 0): string => {
  const label = view.kind === 'Label' || view.kind === 'TextInput' ? ` ${show(view.text)}` : ''
  const line = `${'  '.repeat(depth)}${view.kind}${label}`
  return [line, ...view.children.map(child => tree(child, depth + 1))].join('\n')
}
