/**
 * What the renderer holds for each element, piece of text and kept-child
 * shelf. The host keeps its own tree of these, beside the phone's, so
 * `parentOf` and `nextOf` never ask the phone.
 */
import type * as Renderer from '@effect/ui/Renderer'
import type * as View from '@effect/ui/View'
import type { FluidTransform } from 'nitro-fluid/types'

import type { ListenerSubscription, NAnimator, NGestureRecognizer, NSheet, NView, Point3D } from '../nitro/types.ts'

export type NodeKind =
  /** A native view. */
  | 'element'
  /** Words. No view of its own: its text goes into the label above it. */
  | 'text'
  /** Where a kept child's nodes wait. Never on screen. */
  | 'container'
  /** A list cell's content view, which the phone made. The root of a row's tree. */
  | 'cell'

export class NitroNode {
  parent: NitroNode | undefined = undefined
  readonly children: Array<NitroNode> = []
  /** Props as the view last gave them. */
  readonly props: Record<string, unknown> = {}
  /** The layout last given to the engine, with the tag's defaults. */
  appliedLayout: object | undefined = undefined
  handlers: Readonly<Record<string, View.Handler<unknown, any>>> = {}
  dispatch: Renderer.Dispatch | undefined = undefined
  text = ''
  /** The native view this node's view is a child of now, if any. */
  attachedTo: NView | undefined = undefined
  /** Recognisers by kind: `tap`, `touch`, `pan`. */
  readonly gestures = new Map<string, NGestureRecognizer>()
  subscriptions: Array<ListenerSubscription> = []
  /** Let go of its recognisers and listeners: removed and not put back by the end of a flush. */
  released = false
  isPressed = false
  /** A spring moving the view, and when (by `now()`) it is done. */
  motion: { readonly animator: NAnimator; readonly until: number } | undefined = undefined
  /** With `.drag(...)`: the view's translation when the finger came down. */
  dragFrom: Point3D | undefined = undefined
  /** For `sheet`: the phone's sheet. Its view is the root of its own layout tree. */
  sheet: NSheet | undefined = undefined
  /** For `sheet`: presented and not yet closed. */
  isSheetOpen = false
  /** For `sheet`: the options last sent, as JSON, so an unchanged draw sends nothing. */
  sheetOptions: string | undefined = undefined
  /** With `.contextMenu(...)`: the menu on the view, and its actions as JSON. */
  menu: ListenerSubscription | undefined = undefined
  menuActions: string | undefined = undefined
  /** With `.drag(...)` and `.motion(...)`: where Fluid had the view when the finger came down. */
  dragBase: FluidTransform | undefined = undefined

  constructor(
    readonly kind: NodeKind,
    readonly tag: string,
    /** The native view. Undefined for text and shelves. */
    readonly view: NView | undefined,
    /** Where children go when it is not `view`: a scroll view's content view. */
    readonly content: NView | undefined = undefined,
  ) {}

  get testID(): string | undefined {
    return this.props['testID'] as string | undefined
  }
}
