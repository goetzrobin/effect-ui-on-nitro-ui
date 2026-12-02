/**
 * The Nitro UI host for Effect UI: draws a component tree as Nitro UI's
 * native views (UIKit on iOS, Android Views), with no React.
 *
 *   NitroHost.run(NitroHost.mount(App, {}))
 *
 * Effect UI's renderer changes the screen through a `Renderer.Host`: create
 * an element, set a property, insert, remove, set the event handlers. This
 * file is that Host over Nitro UI's HybridObjects, done the way Nitro UI's
 * own React host config does it (`NitroRendererHostConfig.ts`):
 *
 * - Every element is one native view, made when the renderer asks for it.
 *   A `text` is a label; the words inside it are joined into its `text`.
 *   A `scrollView` is two views: the scroll view and its content view.
 * - An insert or a remove changes the native view tree and the layout
 *   engine's tree in the same call.
 * - `layout` and `style` go through Nitro UI's own prop setters (vendored in
 *   `vendor/nitro-ui`), which skip values that did not change.
 * - `commit` runs once at the end of each flush. It sets label text, calls
 *   `afterUpdate()` on each changed view, gives recognisers to views whose
 *   handlers changed, and then lays out the screen once.
 * - JavaScript runs on the main thread here, so every call above is a
 *   direct call into UIKit. Nothing waits for another thread.
 *
 * Events: presses, press in and out, and pans come from Nitro UI's gesture
 * recognisers; typing from the text field's listener. The host keeps the
 * handlers per element (`setEvents`) and looks them up when a recogniser
 * fires, so a re-render never touches the recognisers.
 *
 * Motion: the host sets a view's translation itself, not through the
 * vendored setter, so it can do it as a spring (`translationSpring` in the
 * style) and stop a running spring before the next move. A view with
 * `.drag(...)` is moved by its own pan recogniser, with no Message per step.
 *
 * Fluid motion: a view with `.motion(...)` is moved by nitro-fluid's module
 * instead. Its springs start at a given velocity, and a finger that comes
 * down on it stops the spring where it is on screen and drags from there.
 * Drag steps still make no Message: each is one `fluid.set` call, with the
 * rubber band, tilt or turn worked out in JavaScript (`dragged`).
 */
import type * as Component from '@effect/ui/Component'
import * as Renderer from '@effect/ui/Renderer'
import type * as View from '@effect/ui/View'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Scheduler from 'effect/Scheduler'
import type * as Scope from 'effect/Scope'

import { rubberBandClamp } from 'nitro-fluid/motion'
import { type FluidTransform, transform as wholeTransform, velocity as wholeVelocity } from 'nitro-fluid/types'

import { processColor } from './color.ts'
import { NitroNode } from './internal/node.ts'
import { type ListController, makeListController } from './internal/list.ts'
import { CHAT_KEYS, type ChatDriver, plainChat, realChat } from './internal/chatView.ts'
import { MORPH_KEYS, setMorph } from './internal/morph.ts'
import { plainShader, realShader, SHADER_KEYS, type ShaderDriver } from './internal/shader.ts'
import * as Nitro from './Nitro.ts'
import {
  GestureState,
  type NCameraView,
  type NContextMenuAction,
  type NGlassView,
  type NLabel,
  type NListView,
  type NLongPressGestureRecognizer,
  type NPanGestureRecognizer,
  type NSheet,
  type NSheetOptions,
  type NTapGestureRecognizer,
  type NTextInput,
  type NChatView,
  type NView,
  type Natives,
  type Point,
  type Point3D,
} from './nitro/types.ts'
import { applyLayoutProps } from './vendor/nitro-ui/LayoutPropSetters.ts'
import type { LayoutStyleProps } from './vendor/nitro-ui/LayoutStyleProps.ts'
import { applyStyleProps, containerStylePropSetters, stylePropSetters } from './vendor/nitro-ui/StyleProps.ts'
import { getViewLayoutNode } from './vendor/nitro-ui/getViewLayoutNode.ts'

export { NitroNode }

type Bag = Record<string, unknown>

/** Layout every view of a tag starts with, as Nitro UI's components give it. */
const DEFAULT_LAYOUT: Readonly<Record<string, LayoutStyleProps>> = {
  // Without it a scroll view is as tall as its content and cannot scroll.
  scrollView: { flex: 1, overflow: 'scroll' },
  list: { flex: 1, overflow: 'hidden' },
}

/** Style keys a label takes itself. The rest go through the shared setters. */
const TEXT_KEYS = ['color', 'fontSize', 'fontWeight', 'lineHeight', 'textAlign'] as const

/** Style keys the host applies itself, to move the view (see `moveTo`). */
const MOTION_KEYS = ['translateX', 'translateY', 'translateZ', 'translationSpring'] as const

const PRESS_EVENTS = ['press', 'pressIn', 'pressOut'] as const

const without = (bag: Bag | undefined, keys: ReadonlyArray<string>): Bag | undefined => {
  if (bag === undefined) return undefined
  const out: Bag = {}
  for (const key in bag) if (!keys.includes(key)) out[key] = bag[key]
  return out
}

/** Where the style puts the view. */
const translationOf = (style: Bag | undefined): Point3D => ({
  x: (style?.['translateX'] as number | undefined) ?? 0,
  y: (style?.['translateY'] as number | undefined) ?? 0,
  z: (style?.['translateZ'] as number | undefined) ?? 0,
})

const springOf = (option: Nitro.DragOptions['springBack']): Nitro.Spring | undefined =>
  option === true ? Nitro.DEFAULT_SPRING : option === false ? undefined : option

const RUBBER_BAND_DIMENSION = 300

/**
 * Where a dragged Fluid view goes for a finger that moved `moved` since it
 * came down on a view at `base`. Worked out from the start on every step,
 * so the rubber band never adds up.
 */
export const dragged = (base: FluidTransform, moved: Point, options: Nitro.DragOptions): FluidTransform => {
  const turns = options.turn !== undefined
  const bounds = options.bounds
  const dimension = bounds?.dimension ?? RUBBER_BAND_DIMENSION
  const rawX = turns || options.axis === 'y' ? base.x : base.x + moved.x
  const rawY = options.axis === 'x' ? base.y : base.y + moved.y
  const x = rubberBandClamp(rawX, bounds?.minX ?? -Infinity, bounds?.maxX ?? Infinity, dimension)
  const y = rubberBandClamp(rawY, bounds?.minY ?? -Infinity, bounds?.maxY ?? Infinity, dimension)
  return {
    ...base,
    x,
    y,
    rotationY: turns ? base.rotationY + moved.x * options.turn! : base.rotationY,
    rotationZ: options.tilt !== undefined ? x * options.tilt : base.rotationZ,
  }
}

const sameTransform = (a: FluidTransform, b: FluidTransform): boolean =>
  a.x === b.x && a.y === b.y && a.scale === b.scale && a.rotationY === b.rotationY && a.rotationZ === b.rotationZ

export type NitroHostHandle = Readonly<{
  host: Renderer.Host<NitroNode>
  /** The node for the window's own view. Mount in it. */
  root: NitroNode
  service: Context.Service.Shape<typeof Nitro.Host>
  stats: Nitro.HostStats
  /** Hands an event to the element's handler. Returns whether one ran. */
  fire: (node: NitroNode, name: string, payload: unknown) => boolean
  /** Lays the screen out at the end of this JavaScript turn. */
  requestLayout: () => void
  /** The element with this testID, if it is in the tree. */
  byTestId: (id: string) => NitroNode | undefined
  /**
   * The services a list row is mounted with. `mountEffect` sets it to the
   * app's own, so a row can use what the app provides.
   */
  setContext: (context: Context.Context<never>) => void
}>

const isElement = (node: NitroNode): boolean => node.kind === 'element' || node.kind === 'cell'

/** The view a node's children go in, or undefined when they are not on screen. */
const hostViewOf = (node: NitroNode | undefined): NView | undefined => {
  if (node === undefined || !isElement(node) || node.tag === 'text') return undefined
  return node.content ?? node.view
}

/** The outermost `text` element a node is inside, if any. */
const labelOf = (node: NitroNode | undefined): NitroNode | undefined => {
  let found: NitroNode | undefined
  for (let at = node; at !== undefined && at.kind === 'element' && at.tag === 'text'; at = at.parent) found = at
  return found
}

const textContent = (node: NitroNode): string => {
  let out = ''
  for (const child of node.children) {
    if (child.kind === 'text') out += child.text
    else if (child.tag === 'text') out += textContent(child)
  }
  return out
}

export const makeHost = (natives: Natives, rootView: NView): NitroHostHandle => {
  const layout = natives.layout
  const stats: Nitro.HostStats = { created: 0, released: 0, dispatched: 0, commits: 0, layouts: 0, cellRenders: 0, shaders: 0 }
  const root = new NitroNode('element', '#root', rootView)
  const changed = new Set<NitroNode>()
  const labels = new Set<NitroNode>()
  const gestures = new Set<NitroNode>()
  /** Removed this flush. Released at commit unless they were put back. */
  const removed = new Set<NitroNode>()
  /** Cells whose tree changed: each is laid out on its own. */
  const cellsToLayout = new Set<NitroNode>()
  const lists = new Map<NitroNode, ListController>()
  const listsToFlush = new Set<ListController>()
  const shaders = new Map<NitroNode, ShaderDriver>()
  /** Weak: a released chat view keeps its driver (and what it showed) in case it is put back. */
  const chats = new WeakMap<NitroNode, ChatDriver>()
  /** Sheets to present, or to send new options to, at commit. */
  const sheetsToSync = new Set<NitroNode>()
  /** Sheets whose subtree changed: each is laid out on its own, at the sheet's size. */
  const sheetsToLayout = new Set<NitroNode>()
  /** Views whose context menu may have changed. */
  const menus = new Set<NitroNode>()
  let mainNeedsLayout = false
  let layoutQueued = false
  let context: Context.Context<never> = Context.empty() as Context.Context<never>

  /** Notes that the tree a node is in must be laid out again at commit. */
  const touch = (node: NitroNode): void => {
    let top = node
    while (top.parent !== undefined) {
      // A sheet's subtree is its own layout tree.
      if (top.sheet !== undefined) {
        sheetsToLayout.add(top)
        return
      }
      top = top.parent
    }
    if (top === root) mainNeedsLayout = true
    else if (top.kind === 'cell') cellsToLayout.add(top)
  }

  const fire = (node: NitroNode, name: string, payload: unknown): boolean => {
    const handler = node.handlers[name]
    if (handler === undefined || node.dispatch === undefined) return false
    stats.dispatched++
    return node.dispatch(name, handler, payload)
  }

  // NATIVE TREE

  const detachNative = (node: NitroNode): void => {
    const parentView = node.attachedTo
    if (parentView === undefined || node.view === undefined) return
    parentView.removeChild(node.view)
    layout.NLRemoveChild(getViewLayoutNode(parentView), getViewLayoutNode(node.view))
    node.attachedTo = undefined
  }

  /** Puts a node's view where its place in the host tree says, or nowhere. */
  const attachNative = (node: NitroNode): void => {
    // A sheet's view is the root of the presented controller: never a child of another view.
    if (node.view === undefined || node.sheet !== undefined) return
    detachNative(node)
    const parent = node.parent
    const parentView = hostViewOf(parent)
    if (parent === undefined || parentView === undefined) return
    const siblings = parent.children
    let before: NView | undefined
    for (let index = siblings.indexOf(node) + 1; index < siblings.length; index++) {
      const sibling = siblings[index]!
      if (sibling.view !== undefined && sibling.attachedTo === parentView) {
        before = sibling.view
        break
      }
    }
    if (before === undefined) {
      parentView.appendChild(node.view)
      layout.NLAppendChild(getViewLayoutNode(parentView), getViewLayoutNode(node.view))
    } else {
      parentView.insertBefore(node.view, before)
      layout.NLInsertBefore(getViewLayoutNode(parentView), getViewLayoutNode(node.view), getViewLayoutNode(before))
    }
    node.attachedTo = parentView
  }

  // LIFETIME

  const listenToTextInput = (node: NitroNode, input: NTextInput): void => {
    node.subscriptions.push(
      input.addOnTextChangedListener(change => {
        fire(node, 'changeText', { text: change.text })
      }),
      input.addOnLayoutInvalidatedListener(() => requestLayout()),
    )
  }

  const release = (node: NitroNode): void => {
    for (const child of node.children) release(child)
    if (node.released || !isElement(node)) return
    node.released = true
    stats.released++
    for (const subscription of node.subscriptions) subscription.remove()
    node.subscriptions = []
    if (shaders.delete(node)) stats.shaders = shaders.size
    chats.get(node)?.release()
    node.menu?.remove()
    node.menu = undefined
    node.menuActions = undefined
    if (node.sheet !== undefined) {
      sheetsToSync.delete(node)
      sheetsToLayout.delete(node)
      if (node.isSheetOpen) node.sheet.dismiss(true)
      node.isSheetOpen = false
      node.sheetOptions = undefined
    }
    if (node.gestures.size > 0) {
      node.view?.setGestureRecognizers(undefined)
      for (const recognizer of node.gestures.values()) recognizer.dispose()
      node.gestures.clear()
    }
    const list = lists.get(node)
    if (list !== undefined) {
      list.close()
      lists.delete(node)
      listsToFlush.delete(list)
    }
  }

  /** A node released earlier and put back on screen: listen again. */
  const rearm = (node: NitroNode): void => {
    for (const child of node.children) rearm(child)
    if (!node.released) return
    node.released = false
    if (node.tag === 'textInput') listenToTextInput(node, node.view as NTextInput)
    chats.get(node)?.listen()
    if (Object.keys(node.handlers).length > 0 || node.props[Nitro.DRAG] !== undefined) gestures.add(node)
    if (node.props[Nitro.CONTEXT_MENU] !== undefined) menus.add(node)
    if (node.sheet !== undefined) {
      listenToSheet(node, node.sheet)
      sheetsToSync.add(node)
    }
    if (node.tag === 'list') {
      const list = makeListController(node, node.view as NListView, listHooks)
      lists.set(node, list)
      list.setRows(node.props['rows'] as Nitro.Rows | undefined)
      list.setAnchor(node.props['anchor'] as Nitro.ListAnchor | undefined)
      listsToFlush.add(list)
    }
  }

  // SHEETS

  const listenToSheet = (node: NitroNode, sheet: NSheet): void => {
    // The person drags the sheet to another height: lay its subtree out again.
    node.subscriptions.push(sheet.addOnSizeChangedListener(() => layoutSheet(node)))
  }

  const sheetOptionsOf = (props: Bag): NSheetOptions => {
    const detents = (props['detents'] as ReadonlyArray<Nitro.SheetDetent> | undefined) ?? ['large']
    const initial = props['initialDetent'] as number | undefined
    const corner = props['cornerRadius'] as number | undefined
    return {
      detents: detents.map(detent =>
        detent === 'medium' || detent === 'large' ? { kind: detent } : { kind: 'height', height: detent },
      ),
      ...(initial === undefined ? {} : { initialDetentIndex: initial }),
      grabberVisible: (props['grabber'] as boolean | undefined) ?? true,
      ...(corner === undefined ? {} : { cornerRadius: corner }),
      dismissible: (props['dismissible'] as boolean | undefined) ?? true,
    }
  }

  /** Opens a sheet that is in the tree, or sends an open one its new options. */
  const syncSheet = (node: NitroNode): void => {
    const sheet = node.sheet
    if (sheet === undefined || node.released || node.parent === undefined) return
    const options = sheetOptionsOf(node.props)
    const key = JSON.stringify(options)
    if (node.isSheetOpen) {
      if (key !== node.sheetOptions) sheet.update(options)
      node.sheetOptions = key
      return
    }
    node.isSheetOpen = true
    node.sheetOptions = key
    sheet.present(options, () => {
      // The person closed it. The Model hears of it; the host must not close it again.
      node.isSheetOpen = false
      fire(node, 'dismiss', {})
    })
    sheetsToLayout.add(node)
  }

  // CONTEXT MENUS

  const toMenuAction = (action: Nitro.ContextAction): NContextMenuAction => ({
    id: action.id,
    title: action.title,
    ...(action.systemImage === undefined ? {} : { systemImage: action.systemImage }),
    destructive: action.destructive ?? false,
  })

  /** Puts the view's menu on it, takes it off, or leaves it when the actions are the same. */
  const reconcileMenu = (node: NitroNode): void => {
    const view = node.view
    if (view === undefined || node.released) return
    const actions = (node.props[Nitro.CONTEXT_MENU] as ReadonlyArray<Nitro.ContextAction> | undefined)?.map(toMenuAction)
    const key = actions === undefined ? undefined : JSON.stringify(actions)
    if (key === node.menuActions) return
    node.menu?.remove()
    node.menu = undefined
    node.menuActions = key
    if (actions === undefined) return
    node.menu = natives.attachContextMenu(view, actions, id => {
      fire(node, 'contextAction', { id })
    })
  }

  // GESTURES

  const styleSetters = (node: NitroNode) =>
    node.tag === 'text' ? stylePropSetters : (containerStylePropSetters as typeof stylePropSetters)

  /** The style keys that go through the vendored setters. */
  const ownKeys = (node: NitroNode): ReadonlyArray<string> =>
    node.tag === 'text' ? [...TEXT_KEYS, ...MOTION_KEYS] : MOTION_KEYS

  const lookOf = (node: NitroNode): Bag | undefined => without(node.props['style'] as Bag | undefined, ownKeys(node))

  // MOTION

  /** Stops a spring still moving the view. It stays where it is now. */
  const stopMotion = (node: NitroNode): void => {
    const motion = node.motion
    node.motion = undefined
    // Only while it runs: an animator that has finished has nothing to stop.
    if (motion !== undefined && natives.now() < motion.until) motion.animator.stopAnimation(true)
  }

  // FLUID MOTION

  const fluid = natives.fluid

  const fluidSpringOf = (spring: Nitro.Spring) => ({ duration: spring.duration, dampingRatio: spring.damping })

  /** Springs a Fluid view to `to`. `motionEnd` names `id` when it settles or is stopped. */
  const springFluid = (node: NitroNode, to: FluidTransform, spring: Nitro.Spring, velocity: FluidTransform, id: Nitro.Motion['id']) => {
    const view = node.view!
    fluid!.spring(view, to, fluidSpringOf(spring), velocity, finished => {
      // Off screen for good: nobody is listening for it any more.
      if (node.released) return
      fire(node, 'motionEnd', { ...fluid!.current(view), id, finished } satisfies Nitro.MotionEndPayload)
    })
  }

  /** `.motion(...)` changed: put the view there, or spring it there from where it is on screen. */
  const setMotion = (node: NitroNode, motion: Nitro.Motion | undefined, previous: Nitro.Motion | undefined): void => {
    const view = node.view
    if (view === undefined || motion === undefined) return
    const to = wholeTransform(motion.to)
    if (previous !== undefined && previous.id === motion.id && sameTransform(to, wholeTransform(previous.to))) return
    if (fluid === undefined) {
      // No Fluid module in the app: jump, with what Nitro UI's View can do. No 3D turn.
      view.setTranslation(to.x, to.y, 0)
      view.setScale(to.scale, to.scale, 1)
      view.setRotation(to.rotationZ)
      return
    }
    if (previous === undefined || motion.spring === false) {
      fluid.set(view, to)
      return
    }
    springFluid(node, to, motion.spring ?? Nitro.DEFAULT_SPRING, wholeVelocity(motion.velocity), motion.id)
  }

  /**
   * The pan handler for a dragged Fluid view. Down: stop any spring where it
   * is (which sends `motionEnd` with `finished: false`). Each step: one
   * `fluid.set`. Up: one `dragEnd`, and with `springBack` a spring to the
   * motion's `to` at the finger's velocity.
   */
  const onFluidPan = (node: NitroNode, recognizer: NPanGestureRecognizer): void => {
    const view = node.view!
    const api = fluid!
    const state = recognizer.state
    const options = (node.props[Nitro.DRAG] as Nitro.DragOptions | undefined) ?? {}
    if (state === GestureState.Began) {
      api.stop(view)
      node.dragBase = api.current(view)
    }
    const base = node.dragBase ?? api.current(view)
    const at = dragged(base, recognizer.translation(rootView), options)
    api.set(view, at)
    if (state === GestureState.Began || state === GestureState.Changed) return
    node.dragBase = undefined
    const speed = recognizer.velocity(rootView)
    const turns = options.turn !== undefined
    const velocity = wholeVelocity({
      x: turns || options.axis === 'y' ? 0 : speed.x,
      y: options.axis === 'x' ? 0 : speed.y,
      rotationY: turns ? speed.x * options.turn! : 0,
      rotationZ: options.tilt !== undefined && !turns ? speed.x * options.tilt : 0,
    })
    const spring = springOf(options.springBack)
    const motion = node.props[Nitro.MOTION] as Nitro.Motion | undefined
    if (spring !== undefined && motion !== undefined) springFluid(node, wholeTransform(motion.to), spring, velocity, motion.id)
    fire(node, 'dragEnd', {
      translationX: at.x,
      translationY: at.y,
      velocityX: speed.x,
      velocityY: speed.y,
      rotationY: at.rotationY,
      velocityRotationY: velocity.rotationY,
    } satisfies Nitro.DragEndPayload)
  }

  /** Moves the view to `to`: at once, or as a spring that runs on the phone. */
  const moveTo = (node: NitroNode, to: Point3D, spring: Nitro.Spring | undefined): void => {
    const view = node.view
    if (view === undefined) return
    stopMotion(node)
    if (spring === undefined) {
      view.setTranslation(to.x, to.y, to.z)
      return
    }
    const animator = view.animateSpring(spring.duration, spring.damping, () => view.setTranslation(to.x, to.y, to.z))
    animator.startAnimation()
    node.motion = { animator, until: natives.now() + spring.duration * 1000 }
  }

  const setPressed = (node: NitroNode, isPressed: boolean): void => {
    if (node.isPressed === isPressed || node.view === undefined) return
    node.isPressed = isPressed
    const pressed = node.props[Nitro.PRESSED_STYLE] as Bag | undefined
    if (pressed === undefined) return
    const look = lookOf(node) ?? {}
    const over = { ...look, ...pressed }
    if (isPressed) applyStyleProps(node.view, over, look, styleSetters(node) as never)
    else applyStyleProps(node.view, look, over, styleSetters(node) as never)
    node.view.afterUpdate()
  }

  const panPayload = (state: number, recognizer: NPanGestureRecognizer): Nitro.PanPayload => {
    const at = recognizer.translation(rootView)
    const speed = recognizer.velocity(rootView)
    return {
      state:
        state === GestureState.Began
          ? 'began'
          : state === GestureState.Ended
            ? 'ended'
            : state === GestureState.Changed
              ? 'changed'
              : 'cancelled',
      translationX: at.x,
      translationY: at.y,
      velocityX: speed.x,
      velocityY: speed.y,
    }
  }

  const makeRecognizer = (node: NitroNode, kind: string) => {
    if (kind === 'tap') {
      const tap = natives.createTap()
      tap.onTap = (_: NTapGestureRecognizer) => {
        fire(node, 'press', {})
      }
      return tap
    }
    if (kind === 'touch') {
      // A long press that begins at once: UIKit's way to see a finger come down and lift.
      const touch = natives.createLongPress()
      touch.minimumPressDuration = 0
      touch.onLongPress = (recognizer: NLongPressGestureRecognizer) => {
        const state = recognizer.state
        if (state === GestureState.Began) {
          setPressed(node, true)
          fire(node, 'pressIn', {})
        } else if (state === GestureState.Ended) {
          setPressed(node, false)
          fire(node, 'pressOut', {})
          fire(node, 'press', {})
        } else if (state === GestureState.Cancelled || state === GestureState.Failed) {
          setPressed(node, false)
          fire(node, 'pressOut', {})
        }
      }
      return touch
    }
    if (kind === 'hold') {
      // UIKit's own long press: half a second, then one event.
      const hold = natives.createLongPress()
      hold.minimumPressDuration = 0.5
      hold.onLongPress = (recognizer: NLongPressGestureRecognizer) => {
        if (recognizer.state === GestureState.Began) fire(node, 'longPress', {})
      }
      return hold
    }
    const pan = natives.createPan()
    if (kind === 'drag') {
      // Each step reads the pan's translation and makes one setTranslation
      // call. That is still JavaScript on every step: Nitro UI has no drag
      // that stays on the native side. But nothing else runs: no Message,
      // no update, no draw.
      pan.onPan = (recognizer: NPanGestureRecognizer) => {
        if (fluid !== undefined && node.props[Nitro.MOTION] !== undefined) return onFluidPan(node, recognizer)
        const view = node.view!
        const state = recognizer.state
        if (state === GestureState.Began) {
          stopMotion(node)
          node.dragFrom = view.translation
        }
        const from = node.dragFrom ?? view.translation
        const moved = recognizer.translation(rootView)
        const at = { x: from.x + moved.x, y: from.y + moved.y, z: from.z }
        if (state === GestureState.Began || state === GestureState.Changed) {
          view.setTranslation(at.x, at.y, at.z)
          return
        }
        node.dragFrom = undefined
        const speed = recognizer.velocity(rootView)
        const options = node.props[Nitro.DRAG] as Nitro.DragOptions | undefined
        const spring = springOf(options?.springBack)
        if (spring !== undefined) moveTo(node, translationOf(node.props['style'] as Bag | undefined), spring)
        else view.setTranslation(at.x, at.y, at.z)
        fire(node, 'dragEnd', { translationX: at.x, translationY: at.y, velocityX: speed.x, velocityY: speed.y })
      }
      return pan
    }
    pan.onPan = (recognizer: NPanGestureRecognizer) => {
      fire(node, 'pan', panPayload(recognizer.state, recognizer))
    }
    return pan
  }

  /** Gives a view the recognisers its handlers need, and only when that set changes. */
  const reconcileGestures = (node: NitroNode): void => {
    const view = node.view
    if (view === undefined || node.released) return
    const has = (name: string) => node.handlers[name] !== undefined
    const wants = new Set<string>()
    const pressNeedsTouch =
      has('pressIn') || has('pressOut') || node.props[Nitro.PRESSED_STYLE] !== undefined
    if (PRESS_EVENTS.some(has)) wants.add(pressNeedsTouch ? 'touch' : 'tap')
    if (has('longPress')) wants.add('hold')
    // A dragged view's pan moves it; it sends no pan events.
    if (node.props[Nitro.DRAG] !== undefined) wants.add('drag')
    else if (has('pan')) wants.add('pan')
    const same = wants.size === node.gestures.size && [...wants].every(kind => node.gestures.has(kind))
    if (same) return
    for (const [kind, recognizer] of node.gestures) {
      if (!wants.has(kind)) {
        recognizer.dispose()
        node.gestures.delete(kind)
      }
    }
    for (const kind of wants) if (!node.gestures.has(kind)) node.gestures.set(kind, makeRecognizer(node, kind))
    const list = [...node.gestures.values()]
    view.setGestureRecognizers(list.length === 0 ? undefined : list)
    // A label takes no touches until told to.
    if (node.tag === 'text') view.isUserInteractionEnabled = list.length > 0
  }

  // PROPS

  const setLook = (node: NitroNode, style: Bag | undefined, previous: Bag | undefined): void => {
    const view = node.view!
    const keys = ownKeys(node)
    applyStyleProps(view, without(style, keys), without(previous, keys), styleSetters(node) as never)
    const to = translationOf(style)
    const from = translationOf(previous)
    if (to.x !== from.x || to.y !== from.y || to.z !== from.z) {
      moveTo(node, to, style?.['translationSpring'] as Nitro.Spring | undefined)
    }
    if (node.tag !== 'text') return
    const label = view as NLabel
    const value = (key: string) => style?.[key]
    const color = value('color') as string | number | undefined
    label.color = color === undefined ? 0x000000ff : processColor(color)
    label.fontSize = (value('fontSize') as number | undefined) ?? 17
    label.fontWeight = (value('fontWeight') as NLabel['fontWeight'] | undefined) ?? 'regular'
    label.lineHeight = value('lineHeight') as number | undefined
    label.textAlign = value('textAlign') as NLabel['textAlign']
  }

  const setNativeProp = (node: NitroNode, name: string, value: unknown, previous: unknown): void => {
    const view = node.view
    if (view === undefined) return
    const shader = shaders.get(node)
    if (shader !== undefined && SHADER_KEYS.includes(name)) {
      shader.set(name, value, previous)
      return
    }
    if (node.tag === 'morph' && MORPH_KEYS.includes(name)) {
      if (name === 'outline') {
        setMorph(
          view,
          fluid,
          value as Nitro.MorphOutline | undefined,
          previous as Nitro.MorphOutline | undefined,
          node.props['morphSpring'] as Nitro.Spring | undefined,
        )
      }
      return
    }
    const chat = chats.get(node)
    if (chat !== undefined && CHAT_KEYS.includes(name)) {
      chat.set(name, value, previous)
      return
    }
    switch (name) {
      case Nitro.LAYOUT: {
        const next = { ...DEFAULT_LAYOUT[node.tag], ...(value as LayoutStyleProps | undefined) }
        applyLayoutProps(view, next, node.appliedLayout as LayoutStyleProps | undefined)
        node.appliedLayout = next
        return
      }
      case 'style':
        setLook(node, value as Bag | undefined, previous as Bag | undefined)
        return
      case Nitro.MOTION:
        setMotion(node, value as Nitro.Motion | undefined, previous as Nitro.Motion | undefined)
        return
      case Nitro.PRESSED_STYLE:
      case Nitro.DRAG:
        gestures.add(node)
        return
      case Nitro.CONTEXT_MENU:
        menus.add(node)
        return
      case 'detents':
      case 'initialDetent':
      case 'grabber':
      case 'cornerRadius':
      case 'dismissible':
        if (node.sheet !== undefined) sheetsToSync.add(node)
        return
      case 'cameraPosition':
        if (node.tag === 'camera' && 'takePhoto' in view) {
          ;(view as NCameraView).position = (value as 'front' | 'back' | undefined) ?? 'back'
        }
        return
      case 'contentLayout':
        if (node.content !== undefined) {
          applyLayoutProps(node.content, value as LayoutStyleProps, previous as LayoutStyleProps | undefined)
          node.content.afterUpdate()
        }
        return
      case 'isUserInteractionEnabled':
        view.isUserInteractionEnabled = (value as boolean | undefined) ?? true
        return
      case 'numberOfLines':
        ;(view as NLabel).numberOfLines = (value as number | undefined) ?? 0
        return
      case 'ellipsizeMode':
        ;(view as NLabel).ellipsizeMode = (value as 'tail' | 'clip' | undefined) ?? 'tail'
        return
      case 'placeholder':
        ;(view as NTextInput).placeholder = value as string | undefined
        return
      case 'value': {
        const input = view as NTextInput
        const text = (value as string | undefined) ?? ''
        if (input.text !== text) input.setText(text)
        return
      }
      case 'showsVerticalScrollIndicator':
        ;(view as unknown as { showsVerticalScrollIndicator: boolean }).showsVerticalScrollIndicator = (value as boolean | undefined) ?? true
        return
      case 'glassEffect':
        ;(view as NGlassView).effect = (value as 'regular' | 'clear' | undefined) ?? 'regular'
        return
      case 'interactive':
        ;(view as NGlassView).interactive = (value as boolean | undefined) ?? false
        return
      case 'tint':
        ;(view as NGlassView).tintColor = value === undefined ? undefined : processColor(value as string)
        return
      case 'rows': {
        const list = lists.get(node)
        if (list !== undefined) {
          list.setRows(value as Nitro.Rows | undefined)
          listsToFlush.add(list)
        }
        return
      }
      case 'anchor': {
        const list = lists.get(node)
        if (list !== undefined) {
          list.setAnchor(value as Nitro.ListAnchor | undefined)
          listsToFlush.add(list)
        }
        return
      }
      default:
        // testID and props for the host alone: kept on the node, nothing to send.
        return
    }
  }

  // CREATE

  const createView = (
    tag: string,
    props: Readonly<Bag>,
  ): { view: NView; content?: NView; shader?: ShaderDriver; sheet?: NSheet } => {
    switch (tag) {
      case 'view':
      case 'pressable':
      case 'morph':
        return { view: natives.createView() }
      case 'text':
        return { view: natives.createLabel() }
      case 'textInput':
        return { view: natives.createTextInput(props['multiline'] === true) }
      case 'scrollView': {
        const view = natives.createScrollView()
        const content = natives.createScrollViewContent()
        view.appendChild(content)
        layout.NLAppendChild(getViewLayoutNode(view), getViewLayoutNode(content))
        return { view, content }
      }
      case 'list':
        return { view: natives.createListView(run => natives.queueMicrotask(run)) }
      case 'glass':
        return { view: natives.createGlassView() ?? natives.createView() }
      case 'shader': {
        const real = natives.createShaderView()
        if (real !== undefined) return { view: real, shader: realShader(real) }
        const plain = natives.createView()
        return { view: plain, shader: plainShader(plain, natives) }
      }
      case 'sheet': {
        const sheet = natives.createSheet()
        if (sheet === undefined) throw new Error('h.sheet needs nitro-system in the app (iOS only for now).')
        return { view: sheet.view, sheet }
      }
      case 'camera':
        // Without nitro-system, a plain view stands in, as glass does.
        return { view: natives.createCameraView() ?? natives.createView() }
      case 'chatView':
        // Without nitro-chat-view, a plain view stands in; the driver is made with the node, which its events need.
        return { view: natives.createChatView() ?? natives.createView() }
      default:
        throw new Error(
          `effect-ui-nitro has no <${tag}>. It draws ${Nitro.layoutTags.join(', ')}, text, ${Nitro.voidTags.join(', ')}.`,
        )
    }
  }

  // LISTS

  const listHooks = {
    host: undefined as unknown as Renderer.Host<NitroNode>,
    context: () => context,
    makeCell: (container: NView) => new NitroNode('cell', '#cell', container),
    rowEvent: (list: NitroNode, event: unknown) => {
      fire(list, 'rowEvent', event)
    },
    rendered: (cell: NitroNode) => {
      stats.cellRenders++
      layoutCell(cell)
    },
  }

  // LAYOUT

  const layoutCell = (cell: NitroNode): void => {
    const node = getViewLayoutNode(cell.view!)
    // As Nitro UI's own list does: the cell's content is sized by its own layout.
    layout.NLSolve(node, Number.NaN, Number.NaN)
    layout.NLApplyLayout(node)
    stats.layouts++
  }

  const performLayout = (): void => {
    mainNeedsLayout = false
    layoutQueued = false
    const node = getViewLayoutNode(rootView)
    const { width, height } = rootView.getFrame()
    layout.NLSolve(node, width, height)
    layout.NLApplyLayout(node)
    stats.layouts++
  }

  /** A sheet's subtree, at the size of the sheet's view. */
  const layoutSheet = (sheet: NitroNode): void => {
    if (sheet.view === undefined || !sheet.isSheetOpen) return
    const node = getViewLayoutNode(sheet.view)
    const { width, height } = sheet.view.getFrame()
    layout.NLSolve(node, width, height)
    layout.NLApplyLayout(node)
    stats.layouts++
  }

  const requestLayout = (): void => {
    if (layoutQueued) return
    layoutQueued = true
    natives.queueMicrotask(() => {
      if (layoutQueued) performLayout()
    })
  }

  // THE HOST

  const host: Renderer.Host<NitroNode> = {
    elements: [Nitro.name],
    controlled: new Set(['value']),
    runsMounts: true,

    createElement(tag, props) {
      const { view, content, shader, sheet } = createView(tag, props)
      const node = new NitroNode('element', tag, view, content)
      if (shader !== undefined) {
        shaders.set(node, shader)
        stats.shaders = shaders.size
      }
      if (sheet !== undefined) {
        node.sheet = sheet
        listenToSheet(node, sheet)
        sheetsToSync.add(node)
      }
      stats.created++
      const defaults = DEFAULT_LAYOUT[tag]
      if (defaults !== undefined) {
        applyLayoutProps(view, defaults)
        node.appliedLayout = defaults
      }
      if (tag === 'textInput') listenToTextInput(node, view as NTextInput)
      if (tag === 'chatView') {
        const isReal = (view as Partial<NChatView>).setOnEvent !== undefined
        chats.set(node, isReal ? realChat(view as NChatView, (name, payload) => void fire(node, name, payload)) : plainChat)
      }
      if (tag === 'list') lists.set(node, makeListController(node, view as NListView, listHooks))
      changed.add(node)
      return node
    },

    createText(text) {
      const node = new NitroNode('text', '#text', undefined)
      node.text = text
      return node
    },

    createContainer() {
      return new NitroNode('container', '#shelf', undefined)
    },

    setText(node, text) {
      node.text = text
      const label = labelOf(node.parent)
      if (label !== undefined) {
        labels.add(label)
        touch(label)
      }
    },

    setAttr(node, name, value) {
      host.setProp(node, name, value)
    },

    setProp(node, name, value) {
      const previous = node.props[name]
      if (value === undefined) delete node.props[name]
      else node.props[name] = value
      if (!isElement(node) || previous === value) return
      setNativeProp(node, name, value, previous)
      changed.add(node)
      touch(node)
    },

    insertBefore(parent, node, ref) {
      const from = node.parent
      if (from !== undefined) {
        from.children.splice(from.children.indexOf(node), 1)
        const oldLabel = labelOf(from)
        if (oldLabel !== undefined) labels.add(oldLabel)
      }
      const index = ref === undefined ? parent.children.length : parent.children.indexOf(ref)
      if (index < 0) throw new Error('insertBefore: the reference node is not a child of the parent')
      parent.children.splice(index, 0, node)
      node.parent = parent
      removed.delete(node)
      if (node.released) rearm(node)
      const label = labelOf(parent)
      if (label !== undefined) labels.add(label)
      if (node.view !== undefined) attachNative(node)
      if (node.sheet !== undefined) sheetsToSync.add(node)
      if (node.kind === 'element' && node.tag === 'text' && label === undefined) labels.add(node)
      touch(node)
    },

    remove(node) {
      const parent = node.parent
      if (parent === undefined) return
      touch(parent)
      parent.children.splice(parent.children.indexOf(node), 1)
      node.parent = undefined
      const label = labelOf(parent)
      if (label !== undefined) labels.add(label)
      detachNative(node)
      removed.add(node)
    },

    parentOf: node => node.parent,

    nextOf(node) {
      const siblings = node.parent?.children
      if (siblings === undefined) return undefined
      return siblings[siblings.indexOf(node) + 1]
    },

    setEvents(node, handlers, dispatch) {
      const before = Object.keys(node.handlers)
      node.handlers = handlers
      node.dispatch = dispatch
      const after = Object.keys(handlers)
      if (before.length !== after.length || after.some(name => !before.includes(name))) gestures.add(node)
    },

    commit() {
      stats.commits++
      for (const node of removed) {
        if (node.parent === undefined) release(node)
      }
      removed.clear()
      for (const node of gestures) reconcileGestures(node)
      gestures.clear()
      for (const node of menus) reconcileMenu(node)
      menus.clear()
      for (const label of labels) {
        if (label.view === undefined) continue
        const text = textContent(label)
        const native = label.view as NLabel
        if (native.text !== text) native.text = text
        changed.add(label)
        touch(label)
      }
      labels.clear()
      for (const node of changed) node.view?.afterUpdate()
      changed.clear()
      if (mainNeedsLayout) performLayout()
      for (const sheet of sheetsToSync) syncSheet(sheet)
      sheetsToSync.clear()
      for (const sheet of sheetsToLayout) layoutSheet(sheet)
      sheetsToLayout.clear()
      for (const cell of cellsToLayout) layoutCell(cell)
      cellsToLayout.clear()
      for (const list of listsToFlush) list.flush()
      listsToFlush.clear()
    },
  }
  listHooks.host = host

  const byTestId = (id: string): NitroNode | undefined => {
    const search = (node: NitroNode): NitroNode | undefined => {
      if (node.testID === id) return node
      for (const child of node.children) {
        const found = search(child)
        if (found !== undefined) return found
      }
      for (const list of lists.values()) {
        if (list.owner !== node) continue
        for (const cell of list.cells()) {
          const found = search(cell)
          if (found !== undefined) return found
        }
      }
      return undefined
    }
    return search(root)
  }

  const service: Context.Service.Shape<typeof Nitro.Host> = {
    natives,
    viewOf: node => node.view,
    focus: node => {
      ;(node.view as NTextInput | undefined)?.focus()
    },
    blur: node => {
      ;(node.view as NTextInput | undefined)?.blur()
    },
    stats,
  }

  return {
    host,
    root,
    service,
    stats,
    fire,
    requestLayout,
    byTestId,
    setContext: made => {
      context = made
    },
  }
}

// MOUNTING

export type MountOptions = Readonly<{
  natives: Natives
  /** The view to draw in: the window's root view controller's view. */
  rootView: NView
  /** Called with the host once the first screen is drawn, for a readout or a test. */
  onHost?: ((handle: NitroHostHandle) => void) | undefined
}>

/** The services a mount on this host needs: the renderer and the Nitro host marker. */
export const contextOf = (handle: NitroHostHandle): Context.Context<Renderer.Renderer | Nitro.Host> =>
  Context.make(Renderer.Renderer, { host: handle.host }).pipe(Context.add(Nitro.Host, handle.service))

/** Mounts a component tree on the phone for the life of the current Scope. */
export const mountEffect = <Name extends string, Props, Model, Msg, Events, R, RP = never>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, Nitro.Elements, any>,
  props: Props | Effect.Effect<Props, never, RP>,
  options: MountOptions,
): Effect.Effect<Renderer.Root<Model, Msg, Props>, never, Exclude<R | RP, Nitro.Host> | Scope.Scope> =>
  Effect.gen(function* () {
    const handle = makeHost(options.natives, options.rootView)
    const services = contextOf(handle)
    const app = yield* Effect.context<never>()
    handle.setContext(Context.merge(app, services) as Context.Context<never>)
    const root = yield* Effect.provideContext(
      Renderer.mount(component as any, props as any, handle.root, { head: false }),
      Context.merge(app, services),
    )
    options.onHost?.(handle)
    return root as Renderer.Root<Model, Msg, Props>
  }) as any

/** A Layer that mounts `component` for as long as the Layer is alive. */
export const mount = <Name extends string, Props, Model, Msg, Events, R, RP = never>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, Nitro.Elements, any>,
  props: Props | Effect.Effect<Props, never, RP>,
  options: MountOptions,
): Layer.Layer<never, never, Exclude<R | RP, Nitro.Host>> => Layer.effectDiscard(mountEffect(component, props, options)) as any

/**
 * A Scheduler for the phone. Its first rounds run as microtasks, then it
 * moves to timers (`setTimeout`), so long fiber work cannot hold up touches.
 * Nitro UI's runtime has `setTimeout` and `requestAnimationFrame`, and no
 * `setImmediate`.
 */
export const scheduler = (microtaskRounds = 200): Scheduler.Scheduler => {
  let rounds = 0
  return new Scheduler.MixedScheduler('async', run => {
    if (rounds++ < microtaskRounds) {
      let isCancelled = false
      queueMicrotask(() => {
        if (!isCancelled) run()
      })
      return () => {
        isCancelled = true
      }
    }
    const id = setTimeout(run, 0)
    return () => clearTimeout(id)
  })
}

/** Starts the app: launches `main` on the phone's Scheduler. Returns a function that stops it. */
export const run = (main: Layer.Layer<never, never, never>): (() => void) => {
  const fiber = Effect.runFork(Layer.launch(main), { scheduler: scheduler() })
  return () => {
    Effect.runFork(Fiber.interrupt(fiber))
  }
}
