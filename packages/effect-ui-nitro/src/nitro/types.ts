import type {} from 'nitro-ui-layout'
import type { FluidApi } from 'nitro-fluid/types'

/**
 * The parts of Nitro UI's native objects this host uses, written as plain
 * TypeScript interfaces.
 *
 * Nitro UI exports `View`, `Label`, `TextInput`, `ScrollView` and friends
 * from `nitro-ui-renderer/hybrids`, which has no React in it. The list view
 * and the gesture recognisers are only exported from the package's main
 * entry, which loads React. So this file describes them itself, from
 * `src/specs/ListView.nitro.ts` and `src/specs/Gestures/*.nitro.ts` at Nitro
 * UI 0.2.0, and `natives.ts` makes them with `NitroModules.getHybridClass`,
 * the same call Nitro UI's generated code makes.
 *
 * The fake in `testing/` implements these interfaces, so the host can run in
 * Node without a phone.
 */

/** A point, in points. */
export interface Point {
  readonly x: number
  readonly y: number
}

/** A rectangle, in points. */
export interface Frame {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** A point in 3D, in points. */
export interface Point3D {
  readonly x: number
  readonly y: number
  readonly z: number
}

/**
 * A UIViewPropertyAnimator on iOS. It does nothing until `startAnimation()`.
 * From `src/specs/Animations/Animator.nitro.ts`.
 */
export interface NAnimator {
  startAnimation(afterDelay?: number): void
  pauseAnimation(): void
  /** Stops where the view is now. With `true`, no completion runs. */
  stopAnimation(withoutFinishing?: boolean): void
}

/** Something to call `remove()` on to stop listening. */
export interface ListenerSubscription {
  remove(): void
}

/** UIKit's timing curves, as Nitro UI's `AnimationCurve` enum numbers them. */
export const AnimationCurve = { Linear: 0, EaseIn: 1, EaseOut: 2, EaseInOut: 3 } as const
export type AnimationCurve = (typeof AnimationCurve)[keyof typeof AnimationCurve]

/** A native view. Every other view below is one. */
export interface NView {
  readonly layoutNodePtr: number
  clipsToBounds: boolean
  opacity: number
  borderWidth?: number | undefined
  cornerRadius: number
  maskedCorners: Array<'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight'>
  cornerCurve: 'circular' | 'continuous'
  isUserInteractionEnabled: boolean
  setBackgroundColor(color?: number): void
  setBorderColor(color?: number): void
  setHidden(hidden: boolean): void
  setTranslation(x: number, y: number, z: number): void
  readonly translation: Point3D
  setScale(x: number, y: number, z: number): void
  setRotation(degrees: number): void
  getFrame(): Frame
  appendChild(child: NView): void
  insertBefore(child: NView, beforeChild: NView): void
  removeChild(child: NView): void
  afterUpdate(): void
  setGestureRecognizers(recognizers?: Array<NGestureRecognizer>): void
  /**
   * The view changes made in `animations` happen as a spring. `duration` in
   * seconds; a `dampingRatio` of 1 settles with no bounce.
   */
  animateSpring(duration: number, dampingRatio: number, animations: () => void): NAnimator
  /** The view changes made in `animations` happen over `duration` seconds on `curve`. */
  animate(duration: number, curve: AnimationCurve, animations: () => void): NAnimator
}

/** What `Application.createView()` returns. */
export interface NContainerView extends NView {
  setBackgroundGradient(gradient: {
    colors: Array<number>
    locations?: Array<number> | undefined
    start?: Point | undefined
    end?: Point | undefined
  }): void
  setBoxShadows(shadows: Array<{
    offsetX: number
    offsetY: number
    blurRadius: number
    spreadDistance: number
    color: number
    inset: boolean
  }>): void
}

export type FontWeight = 'regular' | 'medium' | 'semibold' | 'bold'
export type TextAlignment = 'start' | 'center' | 'end' | 'justify'

/** A label: one run of text in one style. */
export interface NLabel extends NView {
  text?: string | undefined
  color: number
  fontSize: number
  fontWeight: FontWeight
  lineHeight?: number | undefined
  textAlign?: TextAlignment | undefined
  numberOfLines: number
  ellipsizeMode: 'tail' | 'clip'
}

/** What a text field reports when its text changes. */
export interface TextInputChange {
  readonly text: string
}

/** A text field. The phone owns its text; JavaScript is told about changes. */
export interface NTextInput extends NView {
  readonly multiline: boolean
  readonly text: string
  placeholder?: string | undefined
  readonly isFocused: boolean
  setText(text: string): void
  focus(): boolean
  blur(): boolean
  addOnTextChangedListener(listener: (change: TextInputChange) => void): ListenerSubscription
  addOnLayoutInvalidatedListener(listener: () => void): ListenerSubscription
}

export interface NScrollView extends NView {
  showsVerticalScrollIndicator: boolean
  showsHorizontalScrollIndicator: boolean
}

export type NScrollViewContent = NView

/** One row of a native list, without its data. The data stays in JavaScript. */
export interface ListItemDescriptor {
  id: string
  type: string
  version: number
  width?: number | undefined
  height?: number | undefined
}

/** The phone's own list: UICollectionView on iOS, RecyclerView on Android. */
export interface NListView extends NView {
  setHorizontal(horizontal: boolean): void
  setEstimatedItemSize(size: number | undefined): void
  setAnchorItemId(id: string | undefined, alignment?: number): void
  showsVerticalScrollIndicator: boolean
  applySnapshot(
    items: Array<ListItemDescriptor>,
    animated: boolean,
    renderer: (cellId: number, container: NView, itemId: string, index: number) => void,
    onApplied: () => void
  ): void
  clearDataSource(): void
}

/** The states of a gesture recogniser, as UIKit numbers them. */
export const GestureState = {
  Possible: 0,
  Began: 1,
  Changed: 2,
  Ended: 3,
  Cancelled: 4,
  Failed: 5
} as const

export interface NGestureRecognizer {
  isEnabled: boolean
  readonly state: number
  /** Detaches the recogniser and lets go of its callback. */
  dispose(): void
}

export interface NTapGestureRecognizer extends NGestureRecognizer {
  numberOfTapsRequired: number
  onTap?: ((recognizer: NTapGestureRecognizer, view: NView) => void) | undefined
}

export interface NLongPressGestureRecognizer extends NGestureRecognizer {
  /** Seconds. */
  minimumPressDuration: number
  onLongPress?: ((recognizer: NLongPressGestureRecognizer, view: NView) => void) | undefined
}

export interface NPanGestureRecognizer extends NGestureRecognizer {
  translation(inParent: NView): Point
  velocity(inParent: NView): Point
  onPan?: ((recognizer: NPanGestureRecognizer, view: NView) => void) | undefined
}

/** `nitro-ui-glass`'s view: Liquid Glass on iOS 26 and later, a plain view elsewhere. */
export interface NGlassView extends NView {
  effect: 'regular' | 'clear'
  interactive: boolean
  tintColor: number | undefined
}

/** The shaders `nitro-shader-view` has built in. */
export type ShaderName = 'breath' | 'thinking' | 'noise' | 'sphere' | 'cube' | 'bloom'

/**
 * `nitro-shader-view`'s view: one built-in fragment shader drawn over the
 * whole view on every frame, on the native side's own clock.
 */
export interface NShaderView extends NView {
  shader: ShaderName
  /** 0xRRGGBBAA. */
  color: number
  /** 0xRRGGBBAA. */
  backdrop: number
  /** 0 to 1. */
  intensity: number
  /** Stops the shader's clock and any phase easing where they are. */
  paused: boolean
  /** How many dots `sphere` and `cube` draw. */
  count: number
  /** A dot's radius as a share of the view's shorter side. */
  dotSize: number
  /** The dot shaders breathe on their own slow cycle and ignore the phase. */
  idle: boolean
  /** Eases the phase from where it is to `target` over `seconds` on the native side. */
  setPhaseTarget(target: number, seconds: number): void
}

/** What the native chat view tells JavaScript. Fields an event does not use are empty. See `nitro-chat-view`. */
export interface NChatViewEvent {
  readonly kind:
    | 'send'
    | 'changeText'
    | 'micPressed'
    | 'attachPressed'
    | 'stopPressed'
    | 'linkPressed'
    | 'contextAction'
    | 'scrolledAway'
    | 'askAbout'
    | 'attachmentsPicked'
    | 'attachmentRemoved'
  readonly text: string
  readonly id: string
  readonly action: string
  readonly url: string
  readonly isAtBottom: boolean
}

/**
 * `nitro-chat-view`'s view: a whole chat screen drawn natively. Messages go
 * in as JSON in the format of `nitro-chat-view/wire`; events come out
 * through one listener.
 */
export interface NChatView extends NView {
  placeholder: string
  showsMic: boolean
  showsAttach: boolean
  isStreaming: boolean
  notice: string
  setMessages(json: string): void
  setMessage(id: string, json: string): void
  appendToMessage(id: string, json: string): void
  setComposerText(text: string): void
  setComposerAttachments(json: string): void
  scrollToLatest(animated: boolean): void
  setOnEvent(listener: (event: NChatViewEvent) => void): void
}

/**
 * How shaders are drawn on this phone:
 * - `gpu`: by `nitro-shader-view` on the GPU (Metal, or AGSL on Android 13 and later);
 * - `plain`: by `nitro-shader-view` as a plain shape, still on its own clock (older Android);
 * - `none`: the app has no `nitro-shader-view`; the host stands in a plain view it animates with `View.animate`.
 */
export type ShaderSupport = 'gpu' | 'plain' | 'none'

/**
 * A sheet: a Nitro UI ViewController whose view the host draws into, shown
 * with `nitro-system`'s SheetPresenter. See `natives.ts`.
 */
export interface NSheetDetent {
  readonly kind: 'medium' | 'large' | 'height'
  readonly height?: number
}

export interface NSheetOptions {
  readonly detents: Array<NSheetDetent>
  readonly initialDetentIndex?: number
  readonly grabberVisible: boolean
  readonly cornerRadius?: number
  readonly dismissible: boolean
}

export interface NSheet {
  /** The sheet's own root view. It is never a child of another view. */
  readonly view: NContainerView
  /** `onDismiss` runs only when the person swipes the sheet away. */
  present(options: NSheetOptions, onDismiss: () => void): void
  update(options: NSheetOptions): void
  dismiss(animated: boolean): void
  addOnSizeChangedListener(listener: () => void): ListenerSubscription
}

/** One action in a context menu. From `nitro-system`'s `ContextMenuAction`. */
export interface NContextMenuAction {
  readonly id: string
  readonly title: string
  readonly systemImage?: string
  readonly destructive: boolean
}

/** A camera preview from `nitro-system` (AVCaptureVideoPreviewLayer). */
export interface NCameraView extends NView {
  position: 'front' | 'back'
  readonly isAvailable: boolean
  takePhoto(): Promise<{ readonly uri: string; readonly width: number; readonly height: number }>
}

/**
 * The software keyboard, as the window's view controller reports it. Nitro
 * UI's `ViewController.keyboardInset` and `Keyboard.dismiss`.
 */
export interface NKeyboard {
  /** Points of the bottom safe area the docked keyboard covers. 0 when it is down. */
  readonly inset: number
  /** Called on every frame while the keyboard moves, and when it settles. */
  onInsetChanged(listener: (inset: number) => void): ListenerSubscription
  /** Hides the keyboard. */
  dismiss(): void
}

/** The layout engine Nitro UI installs as the global `nitroLayout`. */
export type LayoutAPI = typeof globalThis.nitroLayout

/**
 * Everything the host needs from the phone. `natives.ts` makes the real one
 * from Nitro UI; `testing/FakeNitro.ts` makes one that records calls.
 */
export interface Natives {
  createView(): NContainerView
  createLabel(): NLabel
  createTextInput(multiline: boolean): NTextInput
  createScrollView(): NScrollView
  createScrollViewContent(): NScrollViewContent
  createListView(queueMicrotask: (apply: () => void) => void): NListView
  /** Undefined when `nitro-ui-glass` is not in the app. */
  createGlassView(): NGlassView | undefined
  /** Whether glass is real glass on this phone (iOS 26 and later). */
  readonly glassSupported: boolean
  /** Undefined when `nitro-shader-view` is not in the app. */
  createShaderView(): NShaderView | undefined
  readonly shaderSupport: ShaderSupport
  /** Undefined when `nitro-chat-view` is not in the app. */
  createChatView(): NChatView | undefined
  /** Undefined when `nitro-system` is not in the app. */
  createSheet(): NSheet | undefined
  /**
   * Puts a context menu on a view (a long press shows it). Undefined when
   * `nitro-system` is not in the app; then the view has no menu.
   */
  attachContextMenu(
    view: NView,
    actions: Array<NContextMenuAction>,
    onSelect: (id: string) => void,
  ): ListenerSubscription | undefined
  /** Undefined when `nitro-system` is not in the app. */
  createCameraView(): NCameraView | undefined
  createTap(): NTapGestureRecognizer
  createLongPress(): NLongPressGestureRecognizer
  createPan(): NPanGestureRecognizer
  /** nitro-fluid's module, when the app has it: springs with a start velocity, stopped mid-flight, 3D turns. */
  readonly fluid?: FluidApi<NView> | undefined
  readonly layout: LayoutAPI
  /** Undefined when the natives were made without a view controller to ask. */
  readonly keyboard?: NKeyboard | undefined
  /** Opens a link in the app that handles it (Nitro UI's `Linking.openURL`). */
  openURL(url: string): void
  now(): number
  requestAnimationFrame(callback: (time: number) => void): number
  cancelAnimationFrame(id: number): void
  queueMicrotask(callback: () => void): void
}
