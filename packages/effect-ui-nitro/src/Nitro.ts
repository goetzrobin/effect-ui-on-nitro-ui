/**
 * The Nitro UI element vocabulary for Effect UI: `h.view`, `h.text`,
 * `h.pressable`, `h.scrollView`, `h.textInput`, `h.list`, `h.glass`,
 * `h.shader`, `h.sheet` and `h.camera`; `.contextMenu(...)` on any of them.
 *
 *   const Counter = Nitro.component({ name: 'Counter', model, message }).make({
 *     init: () => ({ count: 0 }),
 *     update: { PressedAdd: $ => $.evolve({ count: n => n + 1 }) },
 *     view: (h, model) =>
 *       h.view.layout({ padding: 16 }).children(
 *         h.text(String(model.count)),
 *         h.pressable.on('press', Message.PressedAdd()).children(h.text('Add')),
 *       ),
 *   })
 *
 * Nitro UI keeps layout and look apart, and so does this: `.layout(...)`
 * takes flexbox props (`padding`, `flexDirection`, `gap`, ...) and
 * `.style(...)` takes how the view looks (`background`, `cornerRadius`,
 * `opacity`, ...). A text's `.style(...)` also takes `color`, `fontSize`,
 * `fontWeight`, `lineHeight` and `textAlign`.
 *
 * Words must sit inside `h.text(...)`. One `text` is one native label: a
 * `text` inside a `text` adds its words but not its own style.
 */
import * as Component from '@effect/ui/Component'
import type * as Mount from '@effect/ui/Mount'
import * as Renderer from '@effect/ui/Renderer'
import * as View from '@effect/ui/View'
import * as Context from 'effect/Context'

import type { ColorValue } from './color.ts'
import type { FontWeight, Natives, NView, ShaderName, TextAlignment } from './nitro/types.ts'
import type { LayoutStyleProps } from './vendor/nitro-ui/LayoutStyleProps.ts'
import type { StyleProps } from './vendor/nitro-ui/StyleProps.ts'
import type { NitroNode } from './internal/node.ts'
import type { FluidTransform } from 'nitro-fluid/types'
import type { ChatAttachment, ChatMessageInput } from 'nitro-chat-view/wire'

export type { NitroNode }

/** The node behind an element. A Mount and a ref get one. */
export type Node = NitroNode

export type Layout = LayoutStyleProps

/** A spring, as UIKit's `UIViewPropertyAnimator(duration:dampingRatio:)` takes it. */
export interface Spring {
  /** Seconds. */
  readonly duration: number
  /** 1 settles with no bounce; nearer 0 bounces more. */
  readonly damping: number
}

export const DEFAULT_SPRING: Spring = { duration: 0.5, damping: 0.8 }

export interface Look extends StyleProps {
  /**
   * When set, a change to `translateX`, `translateY` or `translateZ` moves
   * the view there as this spring, on the phone. When not set, it jumps.
   * Leave it off while a finger drags the view, so it keeps up with the
   * finger, and set it for the move back.
   */
  readonly translationSpring?: Spring | undefined
}

export interface TextLook extends Omit<Look, 'background' | 'boxShadow'> {
  readonly background?: ColorValue | undefined
  readonly color?: ColorValue | undefined
  readonly fontSize?: number | undefined
  readonly fontWeight?: FontWeight | undefined
  readonly lineHeight?: number | undefined
  readonly textAlign?: TextAlignment | undefined
}

/** Props every view takes. */
export interface ViewProps {
  /** A name tests can find the view by. Not sent to the phone. */
  readonly testID?: string | undefined
  readonly isUserInteractionEnabled?: boolean | undefined
}

export interface TextProps extends ViewProps {
  /** 0 for as many lines as it needs. */
  readonly numberOfLines?: number | undefined
  readonly ellipsizeMode?: 'tail' | 'clip' | undefined
}

export interface TextInputProps extends ViewProps {
  readonly placeholder?: string | undefined
  /** Set when the field is made, and kept. */
  readonly multiline?: boolean | undefined
}

export interface ScrollViewProps extends ViewProps {
  readonly showsVerticalScrollIndicator?: boolean | undefined
  /** Layout for the content view the scroll view scrolls. */
  readonly contentLayout?: LayoutStyleProps | undefined
}

export interface GlassProps extends ViewProps {
  readonly glassEffect?: 'regular' | 'clear' | undefined
  readonly interactive?: boolean | undefined
  readonly tint?: ColorValue | undefined
}

/**
 * Where a shader's phase should go. The native side eases it there over
 * `seconds`, on its own clock, so JavaScript sends one of these per change
 * and nothing in between.
 */
export interface PhaseTarget {
  /** 0 to 1 for `breath`: 0 is the smallest orb, 1 the fullest. */
  readonly value: number
  readonly seconds: number
  /** A new step sends the target, even to the same value. A redraw with the same step sends nothing. */
  readonly step: number
}

/**
 * A full-view fragment shader, drawn every frame on the GPU by
 * `nitro-shader-view`. Without that module the host shows a plain view
 * with the colour, and a phase target scales it with `View.animate`.
 */
export interface ShaderProps extends ViewProps {
  readonly shader?: ShaderName | undefined
  readonly color?: ColorValue | undefined
  readonly backdrop?: ColorValue | undefined
  /** 0 to 1. */
  readonly intensity?: number | undefined
  /** Stops the shader's clock and any phase easing. */
  readonly paused?: boolean | undefined
  readonly phase?: PhaseTarget | undefined
  /** How many dots `sphere` and `cube` draw. */
  readonly count?: number | undefined
  /** A dot's radius as a share of the view's shorter side, for `sphere`, `cube` and `bloom`. */
  readonly dotSize?: number | undefined
  /** The dot shaders breathe on their own slow cycle, with no phase targets. */
  readonly idle?: boolean | undefined
}

/**
 * A closed outline drawn under a `morph` element's content. Points are x,
 * y, x, y, ... in the element's own coordinates. Give every outline of one
 * element the same number of points: the phone turns one into the next
 * point by point.
 */
export interface MorphOutline {
  readonly points: ReadonlyArray<number>
  readonly fill?: ColorValue | undefined
  readonly stroke?: ColorValue | undefined
  /** Points. */
  readonly lineWidth?: number | undefined
}

/**
 * A view with an outline under its content. A new outline springs from the
 * old one on the phone's side (nitro-fluid's `shape`), with no JavaScript
 * per frame. Without nitro-fluid, a round view of the fill colour.
 */
export interface MorphProps extends ViewProps {
  readonly outline?: MorphOutline | undefined
  /** How the outline turns into the next. */
  readonly morphSpring?: Spring | undefined
}

/**
 * What a native list shows. Each row is its own small Effect UI tree, made
 * from `row` with `{ item, index }` as props. The phone reuses row views as
 * the list scrolls, and the host gives a reused row new props.
 *
 * A row's events (`$.emit(...)`) reach the list's `rowEvent` handler.
 */
export interface Rows<Item = any> {
  readonly items: ReadonlyArray<Item>
  /** A stable key per item. */
  readonly key: (item: Item) => string
  readonly row: Component.Any
  /** Row height in points, if all rows are one height. Helps the phone guess the scroll size. */
  readonly estimatedHeight?: number | undefined
  /**
   * Each row's height in points, when JavaScript knows it. The phone then
   * sizes the cell to it instead of measuring the row's content. Leave it
   * out and each cell is as tall as its content's layout.
   */
  readonly height?: ((item: Item) => number) | undefined
}

/**
 * Keeps one row lined up in the list's viewport until a finger drags the
 * list: `alignment` 0 puts the row's top at the top, 1 its bottom at the
 * bottom. Nitro UI's `setAnchorItemId`. It holds while that row grows, so
 * a chat keeps its newest message in view as the reply streams in.
 *
 * The phone forgets the anchor when the list is dragged. Sending the same
 * anchor again does nothing; change `turn` to set it again after a drag.
 */
export interface ListAnchor {
  readonly id: string
  readonly alignment?: number | undefined
  /** A number that changes each time the anchor should be set again. */
  readonly turn?: number | undefined
}

export interface ListProps extends ViewProps {
  readonly rows?: Rows | undefined
  /** See `ListAnchor`. Undefined lets the list scroll freely. */
  readonly anchor?: ListAnchor | undefined
}

/**
 * A message in a `chatView`: the markdown parser's blocks, so the view
 * draws markdown natively. Keep settled blocks as the same objects between
 * draws (the streaming parser does): the host then sends only the tail.
 */
export type ChatViewMessage = ChatMessageInput

/** A picked image or file, in a message or waiting in the composer. */
export type ChatViewAttachment = ChatAttachment

/**
 * A whole chat screen drawn natively by `nitro-chat-view`: the transcript,
 * the thinking row, the composer and its ride on the keyboard. JavaScript
 * sends messages and props, and gets events; scrolling and keyboard motion
 * never call it. Without the module the host shows a plain view.
 */
export interface ChatViewProps extends ViewProps {
  readonly messages?: ReadonlyArray<ChatViewMessage> | undefined
  /** A reply is streaming: Send becomes Stop. */
  readonly isStreaming?: boolean | undefined
  /** The composer's text. The view sets it when it differs from what is typed there. */
  readonly composerText?: string | undefined
  /** Attachments waiting in the composer: thumbnails and chips over the field, each with a remove button. */
  readonly composerAttachments?: ReadonlyArray<ChatViewAttachment> | undefined
  readonly placeholder?: string | undefined
  readonly showsMic?: boolean | undefined
  readonly showsAttach?: boolean | undefined
  /** A short line over the composer. Empty hides it. */
  readonly notice?: string | undefined
}

/** A height a sheet can rest at: UIKit's `medium` or `large`, or a number of points. */
export type SheetDetent = 'medium' | 'large' | number

export interface SheetProps extends ViewProps {
  /** Lowest first. Default: `['large']`. */
  readonly detents?: ReadonlyArray<SheetDetent> | undefined
  /** The index in `detents` it opens at. Default 0, the lowest. */
  readonly initialDetent?: number | undefined
  /** Show the grabber at the top. Default true. */
  readonly grabber?: boolean | undefined
  readonly cornerRadius?: number | undefined
  /** Whether a swipe down may close it. Default true. */
  readonly dismissible?: boolean | undefined
}

export interface CameraProps extends ViewProps {
  /** Default `back`. */
  readonly cameraPosition?: 'front' | 'back' | undefined
}

/** One row in a context menu. */
export interface ContextAction {
  /** Comes back in the `contextAction` event. */
  readonly id: string
  readonly title: string
  /** An SF Symbols name, such as `trash`. */
  readonly systemImage?: string | undefined
  /** Drawn in red. */
  readonly destructive?: boolean | undefined
}

/** What each tag's `.style(...)` and `.set(...)` take. */
export interface TagOptions {
  readonly view: { readonly style: Look; readonly props: ViewProps }
  readonly pressable: { readonly style: Look; readonly props: ViewProps }
  readonly scrollView: { readonly style: Look; readonly props: ScrollViewProps }
  readonly glass: { readonly style: Look; readonly props: GlassProps }
  readonly shader: { readonly style: Look; readonly props: ShaderProps }
  readonly morph: { readonly style: Look; readonly props: MorphProps }
  readonly text: { readonly style: TextLook; readonly props: TextProps }
  readonly textInput: { readonly style: Look; readonly props: TextInputProps }
  readonly list: { readonly style: Look; readonly props: ListProps }
  readonly sheet: { readonly style: Look; readonly props: SheetProps }
  readonly camera: { readonly style: Look; readonly props: CameraProps }
  readonly chatView: { readonly style: Look; readonly props: ChatViewProps }
}

// FLUID MOTION

/**
 * Where a view is drawn, relative to where layout put it: `x` and `y` in
 * points, `scale`, `rotationY` (degrees about the vertical axis, with
 * perspective) and `rotationZ` (degrees in the plane). A part left out is
 * at rest: 0, or 1 for `scale`.
 */
export type Transform = Partial<FluidTransform>

/**
 * Where the view should be, and how it gets there. See `.motion(...)`.
 */
export interface Motion {
  readonly to: Transform
  /** How it moves to a new `to`. `false` jumps. Default `DEFAULT_SPRING`. */
  readonly spring?: Spring | false | undefined
  /**
   * The velocity the spring starts at, each part per second in its own unit
   * (points, scale, degrees). Pass the finger's velocity from `dragEnd` so the
   * view carries on at the speed it was let go.
   */
  readonly velocity?: Transform | undefined
  /**
   * A new `id` starts a new spring even when `to` is the same, for example
   * a second spring home with a new velocity. `motionEnd` names it.
   */
  readonly id?: string | number | undefined
}

// EVENTS

/** A press has no position: Nitro UI's tap recogniser does not report one. */
export type PressPayload = {}

export interface PanPayload {
  readonly state: 'began' | 'changed' | 'ended' | 'cancelled'
  /** Points moved since the pan began, in the window. */
  readonly translationX: number
  readonly translationY: number
  /** Points per second. */
  readonly velocityX: number
  readonly velocityY: number
}

/** Where a dragged view was let go. See `.drag(...)`. */
export interface DragEndPayload {
  /** The view's translation when the finger lifted, before any spring back. */
  readonly translationX: number
  readonly translationY: number
  /** Points per second as the finger lifted. */
  readonly velocityX: number
  readonly velocityY: number
  /** With `.motion(...)`: the turn about the vertical axis when the finger lifted, and its speed in degrees per second. */
  readonly rotationY?: number
  readonly velocityRotationY?: number
}

/** A spring set by `.motion(...)` ended: it settled, or a finger or a new motion stopped it. */
export interface MotionEndPayload extends FluidTransform {
  /** The `id` of the motion that ended. */
  readonly id: string | number | undefined
  /** True when it settled at its target; false when it was stopped on the way. */
  readonly finished: boolean
}

/** Limits on a drag. Past them the view follows the finger less and less (Apple's rubber band). */
export interface DragBounds {
  readonly minX?: number | undefined
  readonly maxX?: number | undefined
  readonly minY?: number | undefined
  readonly maxY?: number | undefined
  /** How stiff the band is: the size of the area it belongs to, in points. Default 300. */
  readonly dimension?: number | undefined
}

export interface DragOptions {
  /** Spring back to the style's translation (0, 0 unless set) when the finger lifts. `true` uses `DEFAULT_SPRING`. With `.motion(...)`: back to its `to`, at the finger's velocity. */
  readonly springBack?: boolean | Spring | undefined
  /** With `.motion(...)`: follow the finger on one axis only. */
  readonly axis?: 'x' | 'y' | undefined
  /** With `.motion(...)`: rubber-band past these limits. */
  readonly bounds?: DragBounds | undefined
  /** With `.motion(...)`: lean the view as it moves sideways, in degrees per point of `x`, like a card in a hand. */
  readonly tilt?: number | undefined
  /** With `.motion(...)`: a sideways drag turns the view about its vertical axis instead of moving it, in degrees per point. */
  readonly turn?: number | undefined
}

export interface TextPayload {
  readonly text: string
}

export interface Events {
  /** A finger came down on the view and lifted there. */
  readonly press: PressPayload
  /** A finger came down on the view. */
  readonly pressIn: PressPayload
  /** That finger lifted, or slid away. */
  readonly pressOut: PressPayload
  /** A finger is dragging on the view. Not sent for a view with `.drag(...)`. */
  readonly pan: PanPayload
  /** A finger let go of a view with `.drag(...)`. */
  readonly dragEnd: DragEndPayload
  /** The person picked an action from the view's `.contextMenu(...)`. */
  readonly contextAction: ContextActionPayload
  /** A spring from `.motion(...)` ended. */
  readonly motionEnd: MotionEndPayload
  /** A finger has rested on the view for half a second. Sent once, when that time is up. */
  readonly longPress: PressPayload
}

export interface ContextActionPayload {
  readonly id: string
}

export interface SheetEvents extends Events {
  /** The person swiped the sheet away. Not sent when the view takes the sheet out. */
  readonly dismiss: {}
}

export interface TextInputEvents {
  readonly changeText: TextPayload
}

export interface ListEvents {
  /** A row emitted an event. */
  readonly rowEvent: unknown
}

/** What a `chatView` sends. */
export interface ChatViewEvents {
  /** Send was pressed, with the composer's text. The view does not clear it: set `composerText`. */
  readonly send: TextPayload
  readonly changeText: TextPayload
  readonly micPressed: {}
  /** Files in the attach menu (`source` is `files`): open the document picker. Photos and the camera are picked natively. */
  readonly attachPressed: { readonly source: string }
  readonly stopPressed: {}
  readonly linkPressed: { readonly url: string }
  /**
   * A message action: `copy` (already on the pasteboard), `retry`, `good`,
   * `bad`, `share` (the share sheet already opened), `edit` or `reply`.
   */
  readonly contextAction: { readonly id: string; readonly action: string }
  /** The latest content went out of view (`false`) or came back (`true`). */
  readonly scrolledAway: { readonly isAtBottom: boolean }
  /** "Ask Sam about this" on text selected in message `id`. */
  readonly askAbout: { readonly id: string; readonly text: string }
  /** Photos or a camera picture, copied to files the app may read. */
  readonly attachmentsPicked: { readonly attachments: ReadonlyArray<ChatViewAttachment> }
  /** The remove button on a composer attachment. */
  readonly attachmentRemoved: { readonly id: string }
}

export type EventsOf<K extends string> = K extends 'textInput'
  ? TextInputEvents
  : K extends 'list'
    ? ListEvents
    : K extends 'sheet'
      ? SheetEvents
      : K extends 'chatView'
        ? ChatViewEvents
        : Events

// THE HOST SERVICE

/** Counters a screen can show: views made, messages dispatched, layout passes. */
export type HostStats = {
  created: number
  released: number
  dispatched: number
  commits: number
  layouts: number
  cellRenders: number
  /** Shader views the host is driving now. */
  shaders: number
}

/**
 * The Nitro host's marker, and what Commands and Mounts can do with a node.
 * Provided by `NitroHost.mount`.
 */
export class Host extends Context.Service<
  Host,
  {
    readonly natives: Natives
    /** The native view behind an element, or undefined for text. */
    readonly viewOf: (node: Node) => NView | undefined
    readonly focus: (node: Node) => void
    readonly blur: (node: Node) => void
    readonly stats: Readonly<HostStats>
  }
>()('effect-ui-nitro/Nitro/Host') {}

declare module '@effect/ui/Command' {
  interface FrameworkServices {
    readonly NitroHost: Host
  }
}

// BUILDERS

/** Prop names the host reads that are not in a tag's `props`. */
export const PRESSED_STYLE = 'pressedStyle'
export const LAYOUT = 'layout'
export const DRAG = 'drag'
export const CONTEXT_MENU = 'contextMenu'
export const MOTION = 'motion'

type AnyOptions = { readonly style: object; readonly props: object }

const mergeProps = <B extends View.ElementBuilder<any, any, any, any>>(
  builder: B,
  options: Readonly<Record<string, unknown>>,
): B => {
  let next: Record<string, unknown> | undefined
  for (const key in options) {
    if (!Object.hasOwn(options, key)) continue
    const value = options[key]
    next ??= { ...builder.elementProps }
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return next === undefined ? builder : View.withFields(builder, { elementProps: next })
}

/** An element that takes no children: `textInput`, `list`. */
export class VoidElement<
  out Msg,
  out R = never,
  in out E = Record<string, unknown>,
  out Tag extends string = string,
  in O extends AnyOptions = AnyOptions,
> extends View.ElementBuilder<Msg, R, E, Node, Tag> {
  override onMount<R2>(mount: Mount.Issued<Msg | Component.Noop, R2, Node, never>): VoidElement<Msg, R | R2, E, Tag, O>
  override onMount(mount: Mount.Issued<Msg | Component.Noop | View.MountHint, any, Node, never>): never
  override onMount(mount: View.Mount<Msg>): any {
    return (super.onMount as any)(mount)
  }

  /** How the view looks. A later call adds to an earlier one. */
  style(style: O['style']): this {
    return this.prop('style', { ...(this.elementProps['style'] as object | undefined), ...style })
  }

  /** Flexbox layout: size, padding, margin, gap, direction. A later call adds to an earlier one. */
  layout(layout: LayoutStyleProps): this {
    return this.prop(LAYOUT, { ...(this.elementProps[LAYOUT] as object | undefined), ...layout })
  }

  /** Looks laid over `style` while a finger is down. For a view that listens for a press. No Message is sent. */
  pressedStyle(style: O['style']): this {
    return this.prop(PRESSED_STYLE, style)
  }

  /** Native props. `undefined` takes one away. */
  set(props: O['props']): this {
    return mergeProps(this, props as Readonly<Record<string, unknown>>)
  }

  /**
   * A context menu: a long press shows these actions, and picking one sends
   * the `contextAction` event with its id. An empty list takes the menu off.
   */
  contextMenu(actions: ReadonlyArray<ContextAction>): this {
    return this.prop(CONTEXT_MENU, actions.length === 0 ? undefined : actions)
  }

  /**
   * Fluid motion: the view is moved by the Fluid module (nitro-fluid), not
   * by its style. On the first draw it is put at `to`. When `to` or `id`
   * changes it springs there from wherever it is on screen, starting at
   * `velocity`; the spring runs on the phone's side. A finger that comes
   * down on it with `.drag(...)` stops the spring where it is and drags from
   * there, and `motionEnd` says so (`finished: false`).
   *
   * Do not also set `translateX`/`translateY` in its style. Without the
   * Fluid module in the app, the view jumps to `to` with no spring.
   */
  motion(motion: Motion): this {
    return this.prop(MOTION, motion)
  }

  /** A name tests can find the view by. */
  testId(id: string): this {
    return this.prop('testID', id)
  }

  /** A text field's text, from the Model. The phone owns it while the user types. */
  value(this: VoidElement<Msg, R, E, 'textInput', O>, text: string): this {
    return this.prop('value', text) as any
  }

  /** The grey hint in an empty text field. */
  placeholder(this: VoidElement<Msg, R, E, 'textInput', O>, text: string): this {
    return this.prop('placeholder', text) as any
  }

  /** What a native list shows. See `Rows`. */
  rows<Item>(this: VoidElement<Msg, R, E, 'list', O>, rows: Rows<Item>): this {
    return this.prop('rows', rows) as any
  }
}

/** Content a box may hold: elements and child components, never bare text. */
export type NoTextContent<Msg, R = never> =
  | View.Element<Msg, R>
  | View.Child<Msg, R>
  | View.Outlet
  | View.ElementBuilder<Msg, R, any, any>

export type NoTextChildren<Msg, R = never> = ReadonlyArray<NoTextContent<Msg, R> | false | null | undefined>

export type NoTextInput<Msg, R = never> = NoTextContent<Msg, R> | false | null | undefined | NoTextChildren<Msg, R>

/** A box: `view`, `pressable`, `scrollView`, `glass`, `shader`. Refuses bare text. */
export class LayoutElement<
  out Msg,
  out R = never,
  in out E = Record<string, unknown>,
  out Tag extends string = string,
  in O extends AnyOptions = AnyOptions,
> extends VoidElement<Msg, R, E, Tag, O> {
  override onMount<R2>(mount: Mount.Issued<Msg | Component.Noop, R2, Node, never>): LayoutElement<Msg, R | R2, E, Tag, O>
  override onMount(mount: Mount.Issued<Msg | Component.Noop | View.MountHint, any, Node, never>): never
  override onMount(mount: View.Mount<Msg>): any {
    return (super.onMount as any)(mount)
  }

  /**
   * The host moves the view with the finger itself: each pan step is one
   * `setTranslation` call, with no Message and no draw. JavaScript still
   * runs on each step, since Nitro UI has no drag that stays on the native
   * side, but that is all it does. One `dragEnd` event comes when the
   * finger lifts. The view sends no `pan` events while this is set.
   */
  drag(options: DragOptions = {}): this {
    return this.prop(DRAG, options)
  }

  children<const C extends ReadonlyArray<NoTextInput<Msg, any>>>(
    ...inputs: C
  ): LayoutElement<Msg, R | View.Requirements<C[number]>, E, Tag, O> {
    return View.withNoTextContent(this, inputs as ReadonlyArray<View.Input<Msg, any>>, vocabulary) as any
  }
}

/** Text: words and other `text` elements. */
export class TextElement<
  out Msg,
  out R = never,
  in out E = Record<string, unknown>,
  out Tag extends string = string,
  in O extends AnyOptions = AnyOptions,
> extends VoidElement<Msg, R, E, Tag, O> {
  override onMount<R2>(mount: Mount.Issued<Msg | Component.Noop, R2, Node, never>): TextElement<Msg, R | R2, E, Tag, O>
  override onMount(mount: Mount.Issued<Msg | Component.Noop | View.MountHint, any, Node, never>): never
  override onMount(mount: View.Mount<Msg>): any {
    return (super.onMount as any)(mount)
  }

  children<const C extends ReadonlyArray<View.Input<Msg, any>>>(
    ...inputs: C
  ): TextElement<Msg, R | View.Requirements<C[number]>, E, Tag, O> {
    return View.withContent(this, inputs) as any
  }
}

// THE VOCABULARY

export const layoutTags = ['view', 'pressable', 'scrollView', 'glass', 'shader', 'morph', 'sheet'] as const
export const textParents = ['text'] as const
export const voidTags = ['textInput', 'list', 'camera', 'chatView'] as const

export type LayoutTag = (typeof layoutTags)[number]
export type TextParentTag = (typeof textParents)[number]
export type VoidTag = (typeof voidTags)[number]
export type TagName = LayoutTag | TextParentTag | VoidTag

export type Tags<Msg> = {
  readonly [K in LayoutTag]: View.Shorthand<LayoutElement<Msg, never, EventsOf<K>, K, TagOptions[K]>>
} & {
  readonly [K in TextParentTag]: View.Shorthand<TextElement<Msg, never, EventsOf<K>, K, TagOptions[K]>>
} & {
  readonly [K in VoidTag]: VoidElement<Msg, never, EventsOf<K>, K, TagOptions[K]>
}

export interface Elements extends View.Elements {
  readonly Tags: Tags<this['Msg']>
  readonly Host: Host
}

/** `h` for a view function that is not a component: `(h: Nitro.H<Msg>) => ...`. */
export type H<Msg> = View.WithTags<Msg, unknown, Elements>

export const Elements: Elements | undefined = undefined

/** The vocabulary's name, which the host lists in `elements`. */
export const name = 'nitro'

const makeTags = (): Readonly<Record<string, VoidElement<any, any, any, any, any>>> => {
  const out: Record<string, VoidElement<any, any, any, any, any>> = {}
  for (const tag of layoutTags) out[tag] = View.shorthand(new LayoutElement(tag))
  for (const tag of textParents) out[tag] = View.shorthand(new TextElement(tag))
  for (const tag of voidTags) out[tag] = new VoidElement(tag)
  return out
}

export const tags: Readonly<Record<string, VoidElement<any, any, any, any, any>>> = makeTags()

export const vocabulary: View.Vocabulary<Elements> = { name, tags, textParents }

/** Defines a component that draws Nitro UI views. */
export const component: Component.Define<Elements> = Component.withElements(vocabulary)

/** Declares a ref to an element. */
export const ref = (refName: string): Renderer.Ref<Node> => Renderer.ref<Node>(refName)
