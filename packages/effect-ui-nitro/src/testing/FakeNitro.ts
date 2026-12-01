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
 */
import type {
  Frame,
  FontWeight,
  ListItemDescriptor,
  ListenerSubscription,
  NAnimator,
  NContainerView,
  NGestureRecognizer,
  NGlassView,
  NKeyboard,
  NLabel,
  NListView,
  NLongPressGestureRecognizer,
  NPanGestureRecognizer,
  NScrollView,
  NTapGestureRecognizer,
  NTextInput,
  NView,
  Natives,
  Point,
  Point3D,
  TextAlignment,
  TextInputChange,
} from '../nitro/types.ts'
import { GestureState } from '../nitro/types.ts'
import { fakeLayout } from './FakeLayout.ts'

export type FakeKind = 'View' | 'Label' | 'TextInput' | 'ScrollView' | 'ScrollViewContent' | 'ListView' | 'Cell' | 'GlassView'

type Renderer = (cellId: number, container: NView, itemId: string, index: number) => void

const show = (value: unknown): string => {
  if (value instanceof FakeView) return `#${value.id}`
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'function') return 'fn'
  if (value === undefined) return 'undefined'
  return JSON.stringify(value)
}

export class FakeView implements NContainerView, NLabel, NTextInput, NScrollView, NListView, NGlassView {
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

  // Label.
  color = 0x000000ff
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

  // Glass.
  effect: 'regular' | 'clear' = 'regular'
  interactive = false
  tintColor: number | undefined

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
  setScale(x: number, y: number, z: number): void {
    this.note(`setScale(${x}, ${y}, ${z})`)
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
    return this.phone.screen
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
  /** The keyboard: move it with `setInset`. */
  readonly keyboard: NKeyboard & { readonly setInset: (inset: number) => void; dismissed: number }
  /** Links the app asked to open, in order. */
  readonly opened: Array<string>
}

export type FakePhoneOptions = Readonly<{
  glass?: boolean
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
    make: (kind: FakeKind): FakeView => {
      const view = new FakeView(phone as FakePhone, kind, ++ids)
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
    createTap: () => gesture(new FakeTap()),
    createLongPress: () => gesture(new FakeLongPress()),
    createPan: () => gesture(new FakePan()),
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
    },
    frame: (ms = 16) => {
      clock += ms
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
