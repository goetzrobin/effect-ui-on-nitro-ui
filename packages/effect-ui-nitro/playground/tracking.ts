/**
 * Tracking: multiple object tracking, an attention game. Some dots flash
 * as targets, then all of them look alike and wander for 8 seconds; then
 * you tap the ones you followed. Find them all and the next round is
 * harder.
 *
 * Two loops, kept apart:
 * - Effect UI runs the round: phases, taps, score, level. Phases are timed
 *   with Effect (a Subscription that sleeps), so they work under a test
 *   clock. Effect UI draws only when the phase or a pick changes.
 * - A frame loop moves the dots: a Mount on the box asks for every frame
 *   with requestAnimationFrame, steps the world (`mot.ts`) by the time
 *   that passed, and calls setTranslation on each dot's view. No Message,
 *   no draw, as the moving dot on the Search screen does.
 *
 * The frame loop is JavaScript on the main thread, so a busy thread stops
 * the dots. The screen counts dropped frames while they move.
 */
import { Component, Mount, Subscription, UiSchema } from '@effect/ui'
import { Duration, Effect, Schema, Stream } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import { CALM } from './breathing.ts'
import { frameMeter } from './frameMeter.ts'
import * as Look from './look.ts'
import { ARENA, CUE_MS, levelOf, makeWorld, nextLevel, RADIUS, score, step, TRACK_MS, targetsFor, type World } from './mot.ts'

/** How long each flash of the targets lasts. */
export const FLASH_MS = 250
const FLASHES = 6

/** Pale green: a target that was not picked, shown after the round. */
const MISSED = '#b9d0cc'

/** Each round's own seed, from the screen's seed and the round number. */
export const roundSeed = (seed: number, round: number): number => (seed + round * 7919) >>> 0

const Phase = Schema.Literals(['ready', 'cue', 'track', 'answer', 'result'])
type Phase = typeof Phase.Type

export const TrackingMessage = UiSchema.TaggedEnum({
  PressedStart: {},
  Flashed: { round: Schema.Number, on: Schema.Boolean },
  CueEnded: { round: Schema.Number },
  TrackEnded: { round: Schema.Number },
  PressedDot: { index: Schema.Number },
  ReadMeter: { late: Schema.Number, worstMs: Schema.Number },
})

const Model = Schema.Struct({
  seed: Schema.Number,
  round: Schema.Number,
  level: Schema.Number,
  phase: Phase,
  /** Targets drawn marked, during the cue. */
  flashOn: Schema.Boolean,
  picked: Schema.Array(Schema.Number),
  /** The last round's level, for the result. */
  playedLevel: Schema.Number,
  found: Schema.Number,
  foundTotal: Schema.Number,
  targetTotal: Schema.Number,
  late: Schema.Number,
  worstMs: Schema.Number,
})
type Model = typeof Model.Type

const targetsOf = (model: Model, level = model.level) => targetsFor(roundSeed(model.seed, model.round), levelOf(level))

/** The cue: the targets flash, then stay marked until CUE_MS. */
const cue = (round: number) =>
  Subscription.make('Tracking/cue', [round], () =>
    Stream.concat(
      Stream.fromIterable(Array.from({ length: FLASHES }, (_, index) => index % 2 === 1)).pipe(
        Stream.mapEffect(on => Effect.as(Effect.sleep(Duration.millis(FLASH_MS)), TrackingMessage.Flashed({ round, on }))),
      ),
      Stream.fromEffect(
        Effect.as(Effect.sleep(Duration.millis(CUE_MS - FLASHES * FLASH_MS)), TrackingMessage.CueEnded({ round })),
      ),
    ),
  )

const tracking = (round: number) =>
  Subscription.make('Tracking/track', [round], () =>
    Stream.fromEffect(Effect.as(Effect.sleep(Duration.millis(TRACK_MS)), TrackingMessage.TrackEnded({ round }))),
  )

const meter = (round: number) =>
  Subscription.make('Tracking/meter', [round], () =>
    Stream.unwrap(
      Nitro.Host.use(host => Effect.succeed(frameMeter(host.natives).pipe(Stream.map(reading => TrackingMessage.ReadMeter(reading))))),
    ),
  )

/**
 * The frame loop. While the round shows (cue and track) it puts each dot
 * where the world says on every frame; while tracking it also moves the
 * world on by the time since the last frame. A new round makes a new
 * world from the round's seed. Reading the dot views every frame keeps it
 * right when a level adds dots.
 */
const MoveDots = Mount.make(
  'Tracking/move',
  { args: { round: Schema.Number, seed: Schema.Number, level: Schema.Number, phase: Phase } },
  (node: Nitro.Node, first, changes) =>
    Effect.gen(function* () {
      const host = yield* Nitro.Host
      const { natives } = host
      if (host.viewOf(node) === undefined) return Component.noop
      let args = first
      let world: World = makeWorld(roundSeed(args.seed, args.round), levelOf(args.level))
      let last = natives.now()
      let id: number | undefined
      const shows = () => args.phase === 'cue' || args.phase === 'track'
      const place = () => {
        node.children.forEach((child, index) => {
          const dot = world.dots[index]
          const view = host.viewOf(child)
          if (dot !== undefined && view !== undefined) view.setTranslation(dot.x - RADIUS, dot.y - RADIUS, 0)
        })
      }
      const tick = (): void => {
        const at = natives.now()
        if (args.phase === 'track') step(world, at - last)
        last = at
        place()
        id = natives.requestAnimationFrame(tick)
      }
      const follow = (next: typeof first) => {
        if (next.round !== args.round || next.level !== args.level || next.seed !== args.seed) {
          world = makeWorld(roundSeed(next.seed, next.round), levelOf(next.level))
        }
        if (next.phase === 'track' && args.phase !== 'track') last = natives.now()
        args = next
        if (shows() && id === undefined) id = natives.requestAnimationFrame(tick)
        if (!shows() && id !== undefined) {
          natives.cancelAnimationFrame(id)
          id = undefined
        }
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => follow(first)),
        () =>
          Effect.sync(() => {
            if (id !== undefined) natives.cancelAnimationFrame(id)
          }),
      )
      yield* Stream.runForEach(changes, next => Effect.sync(() => follow(next)))
      return yield* Effect.never
    }),
)

export const Tracking = Nitro.component({
  name: 'Tracking',
  props: Schema.Struct({ seed: Schema.Number }),
  model: Model,
  message: TrackingMessage,
}).make({
  init: $ => ({
    seed: $.props.seed,
    round: 0,
    level: 1,
    phase: 'ready' as Phase,
    flashOn: true,
    picked: [],
    playedLevel: 1,
    found: 0,
    foundTotal: 0,
    targetTotal: 0,
    late: 0,
    worstMs: 0,
  }),
  update: {
    PressedStart: $ =>
      $.model.phase === 'ready' || $.model.phase === 'result'
        ? $.evolve({ round: n => n + 1, phase: 'cue', flashOn: true, picked: [], late: 0, worstMs: 0 })
        : $.model,
    Flashed: ($, { round, on }) => (round === $.model.round && $.model.phase === 'cue' ? $.evolve({ flashOn: on }) : $.model),
    CueEnded: ($, { round }) => (round === $.model.round && $.model.phase === 'cue' ? $.evolve({ phase: 'track' }) : $.model),
    TrackEnded: ($, { round }) => (round === $.model.round && $.model.phase === 'track' ? $.evolve({ phase: 'answer' }) : $.model),
    PressedDot: ($, { index }) => {
      const model = $.model
      if (model.phase !== 'answer') return model
      if (model.picked.includes(index)) return $.evolve({ picked: picked => picked.filter(each => each !== index) })
      const picked = [...model.picked, index]
      const config = levelOf(model.level)
      if (picked.length < config.targets) return $.evolve({ picked: () => picked })
      const found = score(targetsOf(model), picked)
      return $.evolve({
        picked: () => picked,
        phase: 'result',
        playedLevel: model.level,
        level: nextLevel(model.level, found, config.targets),
        found,
        foundTotal: total => total + found,
        targetTotal: total => total + config.targets,
      })
    },
    ReadMeter: ($, { late, worstMs }) =>
      late === $.model.late && worstMs === $.model.worstMs ? $.model : $.evolve({ late, worstMs }),
  },
  subscriptions: ({ model }) => [
    model.phase === 'cue' && cue(model.round),
    model.phase === 'track' && tracking(model.round),
    model.phase === 'track' && meter(model.round),
  ],
  view: (h, model) => {
    // During the result, the dots are still the round just played.
    const shownLevel = model.phase === 'result' ? model.playedLevel : model.level
    const config = levelOf(shownLevel)
    const targets = model.round === 0 ? [] : targetsOf(model, shownLevel)
    const colorOf = (index: number): string => {
      const isTarget = targets.includes(index)
      const isPicked = model.picked.includes(index)
      switch (model.phase) {
        case 'cue':
          return isTarget && model.flashOn ? CALM : Look.INK
        case 'answer':
          return isPicked ? CALM : Look.INK
        case 'result':
          return isTarget ? (isPicked ? CALM : MISSED) : isPicked ? Look.DIM : Look.INK
        default:
          return Look.INK
      }
    }
    const status =
      model.phase === 'ready'
        ? `Level ${model.level}: ${config.dots} dots, ${config.targets} to follow. Press Start.`
        : model.phase === 'cue'
          ? `Watch the ${config.targets} marked dots.`
          : model.phase === 'track'
            ? 'Keep your eyes on them.'
            : model.phase === 'answer'
              ? `Tap the ${config.targets} dots you followed.`
              : `${model.found} of ${config.targets} found. Level ${model.level} next.`
    return h.view.layout(Look.page).children(
      h.view.layout({ ...Look.pad, alignItems: 'center' }).children(
        h.text.testId('mot-status').style(Look.label).children(status),
        h.view
          .testId('mot-arena')
          .layout({ width: ARENA, height: ARENA })
          .style({ background: Look.WASH, cornerRadius: 12 })
          .onMount(MoveDots({ round: model.round, seed: model.seed, level: shownLevel, phase: model.phase }))
          .children(
            ...Array.from({ length: config.dots }, (_, index) =>
              h.pressable
                .testId(`mot-dot-${index}`)
                .layout({ position: 'absolute', left: 0, top: 0, width: 2 * RADIUS, height: 2 * RADIUS })
                .style({ background: colorOf(index), cornerRadius: RADIUS })
                .on('press', TrackingMessage.PressedDot({ index })),
            ),
          ),
        (model.phase === 'ready' || model.phase === 'result') &&
          Look.button(h, 'mot-start', model.phase === 'ready' ? 'Start' : 'Next round', TrackingMessage.PressedStart(), true),
        h.text
          .testId('mot-meter')
          .style(Look.small)
          .children(`Dropped frames: ${model.late}. Longest frame: ${model.worstMs} ms.`),
        model.targetTotal > 0 &&
          h.text.testId('mot-total').style(Look.small).children(`Found so far: ${model.foundTotal} of ${model.targetTotal}.`),
        model.phase === 'result' &&
          h.text.style(Look.small).children('Green: found. Pale green: missed. Grey: picked, but not a target.'),
      ),
    )
  },
})
