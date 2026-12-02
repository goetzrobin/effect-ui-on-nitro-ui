/**
 * Mood map: a field of feeling bubbles on a hex grid, coloured by a mood
 * model (pleasant to unpleasant across, lively to low down). Slide the
 * field; let go and it slides a short way, as through sand, then the
 * nearest bubble settles softly in the middle and turns into its own shape.
 * A moment later a pill with the feeling's name comes up from the bottom.
 *
 * Two loops, kept apart, as on the Tracking screen:
 * - Effect UI owns the phase (Idle, Dragging, Gliding, Settled), which
 *   bubble is in focus, and the pill. It draws only when one of those
 *   changes: a grab, a new bubble nearest the middle, a release, a settle.
 * - A Mount on the field owns the motion. Its pan recogniser moves the
 *   plane with the finger, and after a release it plays the snap spring
 *   (nitro-fluid's spring maths, starting at the finger's speed) on
 *   `requestAnimationFrame`. Each frame it only sets transforms: one
 *   translation for the plane and one scale per bubble. No Message, no draw.
 *
 * The bubble in focus turns from a circle into its shape on the phone's
 * side (the `morph` element, nitro-fluid's `shape`), and the one before it
 * turns back.
 */
import { Mount, Subscription, UiSchema } from '@effect/ui'
import { Duration, Effect, Queue, Schema, Stream } from 'effect'
import { rubberBandClamp, springProgress } from 'nitro-fluid/motion'

import * as Nitro from '../src/Nitro.ts'
import { GestureState, type NPanGestureRecognizer } from '../src/nitro/types.ts'
import * as Look from './look.ts'
import {
  BUBBLE,
  colorOf,
  FEELING_LIST,
  glideTarget,
  LAYOUT,
  nearestTo,
  offsetBounds,
  offsetFor,
  outlineOf,
  PLANE,
  type Point,
  scaleAt,
  type ShapeKind,
} from './moodMap.ts'

/** The bubble in the middle when the screen opens: Okay, the middle of the grid. */
export const START = FEELING_LIST.findIndex(each => each.word === 'Okay')
/** How the plane snaps to a bubble: soft, with a little give. */
export const SNAP: Nitro.Spring = { duration: 0.7, damping: 0.82 }
/** How a bubble turns into its shape and back. */
export const MORPH: Nitro.Spring = { duration: 0.6, damping: 0.72 }
/** How long after a settle the pill comes up. */
export const PILL_DELAY_MS = 350
/** Where the pill waits, below the field's bottom edge. */
export const PILL_HIDDEN = 160

export const FieldPhase = UiSchema.TaggedEnum({
  Idle: {},
  Dragging: {},
  Gliding: { target: Schema.Number },
  Settled: { index: Schema.Number },
})
export type FieldPhase = typeof FieldPhase.Type

export const MoodMessage = UiSchema.TaggedEnum({
  /** A finger came down on the field; `caught` when the field was still moving. */
  Grabbed: { caught: Schema.Boolean },
  /** While dragging, a new bubble is nearest the middle. */
  Neared: { index: Schema.Number },
  /** The finger lifted; the field glides to `index`. */
  Released: { index: Schema.Number },
  /** The field came to rest with `index` in the middle. */
  Landed: { index: Schema.Number },
  PressedBubble: { index: Schema.Number },
  PillDue: { settles: Schema.Number },
  PressedForward: {},
})
type MoodMessage = typeof MoodMessage.Type

const Request = Schema.Struct({ index: Schema.Number, turn: Schema.Number })

const Model = Schema.Struct({
  phase: FieldPhase,
  /** The bubble shown in its own shape. */
  focus: Schema.Number,
  /** Counts settles, so a late pill timer is ignored. */
  settles: Schema.Number,
  pill: Schema.Boolean,
  /** A snap asked for by a tap. A new turn starts it. */
  request: Request,
  chosen: Schema.NullOr(Schema.String),
})
type Model = typeof Model.Type

/** Whether the pill is up: only when settled, and after its short delay. */
export const pillShows = (model: Pick<Model, 'phase' | 'pill'>): boolean => model.phase._tag === 'Settled' && model.pill

const pillTimer = (settles: number) =>
  Subscription.make('MoodMap/pill', [settles], () =>
    Stream.fromEffect(Effect.as(Effect.sleep(Duration.millis(PILL_DELAY_MS)), MoodMessage.PillDue({ settles }))),
  )

const outlines = new Map<ShapeKind | 'circle', ReadonlyArray<number>>()
/** The same array each time for a kind, so a redraw sends nothing. */
const outline = (kind: ShapeKind | 'circle') => {
  let found = outlines.get(kind)
  if (found === undefined) {
    found = outlineOf(kind, BUBBLE)
    outlines.set(kind, found)
  }
  return found
}

/** Where the plane starts before the field's size is known: a phone 390 wide, about 600 tall under the header. */
const GUESS: Point = { x: 195, y: 300 }

/**
 * The field's motion. While a finger is down the plane follows it, with a
 * rubber band past the first and last bubbles. On release it projects the
 * flick at the sand rate, picks the bubble nearest that point, and springs
 * there from the finger's speed, one frame at a time. A finger down during
 * the spring stops the plane where it is.
 */
const MoveField = Mount.makeStream(
  'MoodMap/field',
  { args: { request: Request } },
  (node: Nitro.Node, first, changes) =>
    Stream.callback<MoodMessage, never, Nitro.Host>(queue =>
      Effect.gen(function* () {
        const host = yield* Nitro.Host
        const { natives } = host
        const field = host.viewOf(node)
        const planeNode = node.children[0]
        const plane = planeNode === undefined ? undefined : host.viewOf(planeNode)
        if (field === undefined || plane === undefined || planeNode === undefined) return
        const bubbles = () => planeNode.children.map(child => host.viewOf(child))
        const size = () => {
          const { width, height } = field.getFrame()
          return width > 0 && height > 0 ? { width, height } : { width: 2 * GUESS.x, height: 2 * GUESS.y }
        }
        const centre = (): Point => {
          const { width, height } = size()
          return { x: width / 2, y: height / 2 }
        }
        let offset = offsetFor(first.request.index, centre())
        let placedFor = { ...size() }
        let near = first.request.index
        let dragFrom: Point | undefined
        let snap: { from: Point; to: Point; relative: Point; start: number; index: number } | undefined
        let frame: number | undefined

        const place = () => {
          plane.setTranslation(offset.x, offset.y, 0)
          const c = centre()
          bubbles().forEach((view, index) => {
            const at = LAYOUT[index]
            if (view === undefined || at === undefined) return
            const s = scaleAt(Math.hypot(at.x + offset.x - c.x, at.y + offset.y - c.y))
            view.setScale(s, s, 1)
          })
        }
        const emit = (message: MoodMessage) => Queue.offerUnsafe(queue, message)

        const stopSnap = () => {
          if (frame !== undefined) natives.cancelAnimationFrame(frame)
          frame = undefined
          const was = snap !== undefined
          snap = undefined
          return was
        }
        const tick = (): void => {
          frame = undefined
          const run = snap
          if (run === undefined) return
          const t = (natives.now() - run.start) / 1000
          if (t >= SNAP.duration) {
            offset = run.to
            snap = undefined
            place()
            emit(MoodMessage.Landed({ index: run.index }))
            return
          }
          offset = {
            x: run.from.x + (run.to.x - run.from.x) * springProgress(t, SNAP.duration, SNAP.damping, run.relative.x),
            y: run.from.y + (run.to.y - run.from.y) * springProgress(t, SNAP.duration, SNAP.damping, run.relative.y),
          }
          place()
          frame = natives.requestAnimationFrame(tick)
        }
        const snapTo = (index: number, to: Point, velocity: Point) => {
          stopSnap()
          const share = (v: number, d: number) => (Math.abs(d) < 0.5 ? 0 : v / d)
          snap = {
            from: offset,
            to,
            index,
            start: natives.now(),
            relative: { x: share(velocity.x, to.x - offset.x), y: share(velocity.y, to.y - offset.y) },
          }
          frame = natives.requestAnimationFrame(tick)
        }

        const pan = natives.createPan()
        pan.onPan = (recognizer: NPanGestureRecognizer) => {
          const state = recognizer.state
          if (state === GestureState.Began) {
            const caught = stopSnap()
            dragFrom = offset
            emit(MoodMessage.Grabbed({ caught }))
            return
          }
          if (dragFrom === undefined) return
          const c = centre()
          const { width, height } = size()
          const bounds = offsetBounds(c)
          const moved = recognizer.translation(field)
          if (state === GestureState.Changed) {
            offset = {
              x: rubberBandClamp(dragFrom.x + moved.x, bounds.minX, bounds.maxX, width),
              y: rubberBandClamp(dragFrom.y + moved.y, bounds.minY, bounds.maxY, height),
            }
            place()
            const now = nearestTo(offset, c)
            if (now !== near) {
              near = now
              emit(MoodMessage.Neared({ index: now }))
            }
            return
          }
          // Ended, cancelled or failed: glide from where the finger left it.
          dragFrom = undefined
          const velocity = state === GestureState.Ended ? recognizer.velocity(field) : { x: 0, y: 0 }
          const target = glideTarget(offset, velocity, c)
          near = target.index
          emit(MoodMessage.Released({ index: target.index }))
          snapTo(target.index, target.offset, velocity)
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            field.setGestureRecognizers([pan])
            place()
            // The field's size is known after the first layout; place again on the first frame if it changed.
            frame = natives.requestAnimationFrame(() => {
              frame = undefined
              const now = size()
              if (snap === undefined && (now.width !== placedFor.width || now.height !== placedFor.height)) {
                placedFor = now
                offset = offsetFor(near, centre())
                place()
              }
            })
          }),
          () =>
            Effect.sync(() => {
              stopSnap()
              field.setGestureRecognizers(undefined)
              pan.dispose()
            }),
        )
        let turn = first.request.turn
        yield* Stream.runForEach(changes, ({ request }) =>
          Effect.sync(() => {
            if (request.turn === turn) return
            turn = request.turn
            near = request.index
            snapTo(request.index, offsetFor(request.index, centre()), { x: 0, y: 0 })
          }),
        ).pipe(Effect.forkScoped)
      }),
    ),
)

const settledOn = (model: Model, index: number): Model => ({
  ...model,
  phase: FieldPhase.Settled({ index }),
  focus: index,
  settles: model.settles + 1,
  pill: false,
})

export const MoodMap = Nitro.component({
  name: 'MoodMap',
  props: Schema.Struct({}),
  model: Model,
  message: MoodMessage,
}).make({
  init: () => ({
    phase: FieldPhase.Idle(),
    focus: START,
    settles: 0,
    pill: false,
    request: { index: START, turn: 0 },
    chosen: null,
  }),
  update: {
    Grabbed: $ => $.evolve({ phase: () => FieldPhase.Dragging(), pill: false }),
    Neared: ($, { index }) => ($.model.phase._tag === 'Dragging' && $.model.focus !== index ? $.evolve({ focus: index }) : $.model),
    Released: ($, { index }) => $.evolve({ phase: () => FieldPhase.Gliding({ target: index }), focus: index }),
    Landed: ($, { index }) => ($.model.phase._tag === 'Dragging' ? $.model : settledOn($.model, index)),
    PressedBubble: ($, { index }) => {
      const phase = $.model.phase
      if (phase._tag === 'Settled' && phase.index === index) return $.model
      return $.evolve({
        phase: () => FieldPhase.Gliding({ target: index }),
        focus: index,
        pill: false,
        request: request => ({ index, turn: request.turn + 1 }),
      })
    },
    PillDue: ($, { settles }) =>
      $.model.phase._tag === 'Settled' && settles === $.model.settles ? $.evolve({ pill: true }) : $.model,
    PressedForward: $ => {
      const phase = $.model.phase
      return phase._tag === 'Settled' ? $.evolve({ chosen: FEELING_LIST[phase.index]!.word }) : $.model
    },
  },
  subscriptions: ({ model }) => [model.phase._tag === 'Settled' && !model.pill && pillTimer(model.settles)],
  view: (h, model) => {
    const settled = model.phase._tag === 'Settled' ? FEELING_LIST[model.phase.index] : undefined
    const shown = pillShows(model)
    const pillFeeling = settled ?? FEELING_LIST[model.focus]!
    const caption =
      model.chosen === null ? 'Slide the field. Let go, and the nearest feeling settles in the middle.' : `You chose ${model.chosen}.`
    return h.view.layout(Look.page).children(
      h.view.layout({ paddingHorizontal: 16, paddingVertical: 10 }).children(
        h.text.testId('mood-caption').style(Look.small).children(caption),
      ),
      h.view
        .testId('mood-field')
        .layout({ flex: 1, overflow: 'hidden' })
        .onMount(MoveField({ request: model.request }))
        .children(
          h.view
            .testId('mood-plane')
            .layout({ position: 'absolute', left: 0, top: 0, width: PLANE.width, height: PLANE.height })
            .children(
              ...FEELING_LIST.map((feeling, index) => {
                const at = LAYOUT[index]!
                return h.morph
                  .testId(`mood-${index}`)
                  .layout({
                    position: 'absolute',
                    left: at.x - BUBBLE / 2,
                    top: at.y - BUBBLE / 2,
                    width: BUBBLE,
                    height: BUBBLE,
                    alignItems: 'center',
                    justifyContent: 'center',
                  })
                  .set({
                    morphSpring: MORPH,
                    outline: { points: outline(index === model.focus ? feeling.shape : 'circle'), fill: colorOf(index) },
                  })
                  .on('press', MoodMessage.PressedBubble({ index }))
                  .children(
                    h.text
                      .set({ numberOfLines: 1 })
                      .style({ fontSize: 11, fontWeight: 'medium', color: Look.INK })
                      .children(feeling.word),
                  )
              }),
            ),
          h.view
            .testId('mood-pill')
            .layout({
              position: 'absolute',
              left: 16,
              right: 16,
              bottom: 20,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingVertical: 12,
              paddingLeft: 20,
              paddingRight: 12,
              borderWidth: 1,
            })
            .style({
              background: Look.PAPER,
              borderColor: Look.LINE,
              cornerRadius: 30,
              cornerCurve: 'continuous',
              translateY: shown ? 0 : PILL_HIDDEN,
              translationSpring: { duration: 0.45, damping: 0.86 },
              opacity: shown ? 1 : 0,
            })
            .children(
              h.view.layout({ flex: 1, gap: 2 }).children(
                h.text.testId('mood-pill-word').style({ ...Look.label, fontWeight: 'semibold' }).children(pillFeeling.word),
                h.text.testId('mood-pill-about').style(Look.small).children(pillFeeling.about),
              ),
              h.pressable
                .testId('mood-forward')
                .layout({ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' })
                .style({ background: Look.INK, cornerRadius: 20 })
                .pressedStyle({ opacity: 0.7 })
                .on('press', MoodMessage.PressedForward())
                .children(h.text.style({ fontSize: 18, fontWeight: 'semibold', color: Look.PAPER }).children('→')),
            ),
        ),
    )
  },
})
