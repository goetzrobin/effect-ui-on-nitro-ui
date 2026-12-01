/**
 * Breathing: an orb that grows as you breathe in and shrinks as you
 * breathe out, with a cue under it. Box breathing (4-4-4-4) or 4-7-8.
 *
 * The orb is a `shader` element drawing `breath`. At each phase boundary
 * the Model gets a new phase target (where the orb should be, and over how
 * many seconds), and the native side eases the orb there on its own clock.
 * So JavaScript runs once per phase, not once per frame: the cue and the
 * target change together, and nothing changes in between.
 *
 * Time is Effect's: a Subscription per running stretch sleeps for what is
 * left of the phase, then says it ended. Pause removes the Subscription
 * (interrupting the sleep), reads the clock to keep what was left, and
 * pauses the shader's clock. Resume starts a new stretch for the rest.
 */
import { Command, Subscription, UiSchema } from '@effect/ui'
import { Clock, Duration, Effect, Schema, Stream } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import { cueOf, nextStep, type PatternId, patterns, targetOf } from './breathPattern.ts'
import * as Look from './look.ts'

/** How long the orb takes to settle back after Stop, in seconds. */
export const SETTLE_SECONDS = 1.5
export const ORB = 260

/** The orb's colour: a quiet sea green, on the page's white. */
export const CALM = '#4f7a74'

export const ShaderSupport = Schema.Literals(['gpu', 'plain', 'none'])

const Phase = Schema.Struct({ value: Schema.Number, seconds: Schema.Number, step: Schema.Number })

export const BreathingMessage = UiSchema.TaggedEnum({
  PickedPattern: { pattern: Schema.Literals(['box', '478']) },
  PressedStart: {},
  PressedPause: {},
  PressedStop: {},
  /** A stretch of a phase began at `at` (ms, Effect's clock). */
  StretchStarted: { stretch: Schema.Number, at: Schema.Number },
  StretchEnded: { stretch: Schema.Number },
  Paused: { at: Schema.Number },
})
type BreathingMessage = typeof BreathingMessage.Type

const Model = Schema.Struct({
  pattern: Schema.Literals(['box', '478']),
  status: Schema.Literals(['idle', 'running', 'paused']),
  /** The step of the pattern now. */
  index: Schema.Number,
  round: Schema.Number,
  /** Ms left in this step when the current stretch began. */
  left: Schema.Number,
  /** Counts stretches; a new one restarts the timer. */
  stretch: Schema.Number,
  startedAt: Schema.Number,
  phase: Phase,
})
type Model = typeof Model.Type

const ReadClock = Command.make('Breathing/ReadClock', {}, () =>
  Effect.map(Clock.currentTimeMillis, at => BreathingMessage.Paused({ at })),
)

/** Sleeps for what is left of the phase. Removed (and so interrupted) on Pause and Stop. */
const timer = (stretch: number, left: number) =>
  Subscription.make('Breathing/timer', [stretch], () =>
    Stream.concat(
      Stream.fromEffect(Effect.map(Clock.currentTimeMillis, at => BreathingMessage.StretchStarted({ stretch, at }))),
      Stream.fromEffect(Effect.as(Effect.sleep(Duration.millis(left)), BreathingMessage.StretchEnded({ stretch }))),
    ),
  )

/** The Model at the start of step `index`, with a new target for the orb. */
const enterStep = (model: Model, index: number, round: number): Model => {
  const step = patterns[model.pattern].steps[index]!
  return {
    ...model,
    status: 'running',
    index,
    round,
    left: step.seconds * 1000,
    stretch: model.stretch + 1,
    phase: { value: targetOf(step.phase), seconds: step.seconds, step: model.phase.step + 1 },
  }
}

const atRest = (model: Model, pattern: PatternId): Model => ({
  ...model,
  pattern,
  status: 'idle',
  index: 0,
  round: 1,
  left: 0,
  phase: { value: 0, seconds: SETTLE_SECONDS, step: model.phase.step + 1 },
})

export const supportLine = (support: typeof ShaderSupport.Type): string =>
  support === 'gpu'
    ? 'The orb is a shader drawn on the GPU.'
    : support === 'plain'
      ? 'No GPU shaders here: the native view draws a plain circle.'
      : 'No shader view in this app: a plain view scaled with View.animate.'

export const Breathing = Nitro.component({
  name: 'Breathing',
  props: Schema.Struct({ shaderSupport: ShaderSupport }),
  model: Model,
  message: BreathingMessage,
}).make({
  init: () => ({
    pattern: 'box' as PatternId,
    status: 'idle' as const,
    index: 0,
    round: 1,
    left: 0,
    stretch: 0,
    startedAt: 0,
    phase: { value: 0, seconds: 0, step: 0 },
  }),
  update: {
    PickedPattern: ($, { pattern }) =>
      $.model.status === 'idle' ? $.evolve({ pattern }) : atRest($.model, pattern),
    PressedStart: $ => ($.model.status === 'idle' ? enterStep($.model, 0, 1) : $.model),
    PressedPause: $ =>
      $.model.status === 'running'
        ? // A new stretch number, so a timer message already on its way is stale.
          $.evolve({ status: 'paused', stretch: n => n + 1 }).run(ReadClock.make({}))
        : $.model.status === 'paused'
          ? $.evolve({ status: 'running', stretch: n => n + 1 })
          : $.model,
    PressedStop: $ => ($.model.status === 'idle' ? $.model : atRest($.model, $.model.pattern)),
    StretchStarted: ($, { stretch, at }) => (stretch === $.model.stretch ? $.evolve({ startedAt: at }) : $.model),
    StretchEnded: ($, { stretch }) => {
      if (stretch !== $.model.stretch) return $.model
      const next = nextStep(patterns[$.model.pattern], $.model.index)
      return enterStep($.model, next.index, next.newRound ? $.model.round + 1 : $.model.round)
    },
    Paused: ($, { at }) =>
      $.model.status === 'paused' ? $.evolve({ left: left => Math.max(0, left - (at - $.model.startedAt)) }) : $.model,
  },
  subscriptions: ({ model }) => [model.status === 'running' && timer(model.stretch, model.left)],
  view: (h, model) => {
    const pattern = patterns[model.pattern]
    const step = pattern.steps[model.index]!
    const cue = model.status === 'idle' ? 'Ready' : model.status === 'paused' ? 'Paused' : cueOf(step.phase)
    const detail =
      model.status === 'idle'
        ? `${pattern.name}. Press Start.`
        : `${step.seconds} seconds. Round ${model.round}.`
    const row = h.view.layout({ flexDirection: 'row', gap: 8 })
    return h.view.layout(Look.page).children(
      h.view.layout({ ...Look.pad, flex: 1, alignItems: 'center' }).children(
        row.children(
          Look.button(h, 'breath-box', patterns.box.name, BreathingMessage.PickedPattern({ pattern: 'box' }), model.pattern === 'box'),
          Look.button(h, 'breath-478', patterns['478'].name, BreathingMessage.PickedPattern({ pattern: '478' }), model.pattern === '478'),
        ),
        h.view.layout({ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 20 }).children(
          h.shader
            .testId('breath-orb')
            .layout({ width: ORB, height: ORB })
            // Round, so the stand-in without a shader view is a circle too.
            .style({ cornerRadius: ORB / 2 })
            .set({
              shader: 'breath',
              color: CALM,
              backdrop: Look.PAPER,
              intensity: 0.8,
              paused: model.status === 'paused',
              phase: model.phase,
            }),
          h.view.layout({ alignItems: 'center', gap: 4 }).children(
            h.text.testId('breath-cue').style({ fontSize: 30, fontWeight: 'semibold', color: Look.INK }).children(cue),
            h.text.testId('breath-detail').style(Look.small).children(detail),
          ),
        ),
        row.children(
          model.status === 'idle' && Look.button(h, 'breath-start', 'Start', BreathingMessage.PressedStart(), true),
          model.status !== 'idle' &&
            Look.button(h, 'breath-pause', model.status === 'paused' ? 'Resume' : 'Pause', BreathingMessage.PressedPause()),
          model.status !== 'idle' && Look.button(h, 'breath-stop', 'Stop', BreathingMessage.PressedStop()),
        ),
        h.text.testId('breath-support').style(Look.small).children(supportLine(h.props.shaderSupport)),
      ),
    )
  },
})
