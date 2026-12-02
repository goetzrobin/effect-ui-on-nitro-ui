/**
 * Breathing: a form that grows as you breathe in and settles as you breathe
 * out, with a cue under it. The same session runs the Breathing screen (an
 * orb, box or 4-7-8), Dot sphere, Flower breathing (the physiological
 * sigh) and each pattern opened from the Breathing library.
 *
 * The form is a `shader` element. At each phase boundary the Model gets a
 * new phase target (where the form should be, and over how many seconds),
 * and the native side eases it there on its own clock. So JavaScript runs
 * once per phase, not once per frame: the cue, the target and, for a form
 * that tints by phase, the colour change together, and nothing changes in
 * between.
 *
 * Where the session is, is an explicit tagged state: Idle, then one state
 * per kind of step (Inhale, InhaleMore, HoldFull, Exhale, HoldEmpty) with
 * its round, and Done for a pattern with a set number of rounds.
 *
 * Time is Effect's: a Subscription per running stretch sleeps for what is
 * left of the phase, then says it ended. Pause removes the Subscription
 * (interrupting the sleep), reads the clock to keep what was left, and
 * pauses the shader's clock. Resume starts a new stretch for the rest.
 */
import { Command, Subscription, UiSchema } from '@effect/ui'
import { Clock, Duration, Effect, Schema, Stream } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import { CHECK, ICON, MOUTH, NOSE } from './breathIcons.ts'
import { type Form, type FormId, type FormMoment, forms } from './breathForms.ts'
import { type BreathPhase, type BreathStep, cueOfStep, nextStep, type PatternId, patterns } from './breathPattern.ts'
import * as Look from './look.ts'

/** How long the form takes to settle back after Stop or at the end, in seconds. */
export const SETTLE_SECONDS = 1.5
export const ORB = forms.orb.size

/** The orb's colour: a quiet sea green, on the page's white. */
export const CALM = Look.SEA

export const ShaderSupport = Schema.Literals(['gpu', 'plain', 'none'])

const PatternIdSchema = Schema.Literals(['box', '478', 'sigh', 'coherent'])
const FormIdSchema = Schema.Literals(['orb', 'sphere', 'sparseSphere', 'cube', 'bloom'])

const Phase = Schema.Struct({ value: Schema.Number, seconds: Schema.Number, step: Schema.Number })

/** Where a session is. One state per kind of step, each with its round. */
export const Stage = UiSchema.TaggedEnum({
  Idle: {},
  Inhale: { round: Schema.Number },
  InhaleMore: { round: Schema.Number },
  HoldFull: { round: Schema.Number },
  Exhale: { round: Schema.Number },
  HoldEmpty: { round: Schema.Number },
  Done: { rounds: Schema.Number },
})
export type Stage = typeof Stage.Type
type StepTag = Exclude<Stage['_tag'], 'Idle' | 'Done'>

const tagOf: Readonly<Record<BreathPhase, StepTag>> = {
  inhale: 'Inhale',
  inhaleMore: 'InhaleMore',
  holdFull: 'HoldFull',
  exhale: 'Exhale',
  holdEmpty: 'HoldEmpty',
}
const phaseOfTag: Readonly<Record<StepTag, BreathPhase>> = {
  Inhale: 'inhale',
  InhaleMore: 'inhaleMore',
  HoldFull: 'holdFull',
  Exhale: 'exhale',
  HoldEmpty: 'holdEmpty',
}

const stageOf = (phase: BreathPhase, round: number): Stage => ({ _tag: tagOf[phase], round }) as Stage

/** The step of the pattern a running stage is in. Each pattern has one step of each kind. */
export const stepIndexOf = (pattern: PatternId, stage: Stage): number =>
  stage._tag === 'Idle' || stage._tag === 'Done' ? 0 : patterns[pattern].steps.findIndex(step => step.phase === phaseOfTag[stage._tag as StepTag])

export const momentOf = (stage: Stage): FormMoment =>
  stage._tag === 'Idle' ? 'rest' : stage._tag === 'Done' ? 'done' : phaseOfTag[stage._tag]

export const BreathingMessage = UiSchema.TaggedEnum({
  PickedPattern: { pattern: PatternIdSchema },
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
  pattern: PatternIdSchema,
  stage: Stage,
  paused: Schema.Boolean,
  /** Ms left in this step when the current stretch began. */
  left: Schema.Number,
  /** Counts stretches; a new one restarts the timer. */
  stretch: Schema.Number,
  startedAt: Schema.Number,
  phase: Phase,
})
type Model = typeof Model.Type

const isRunning = (model: Model) => model.stage._tag !== 'Idle' && model.stage._tag !== 'Done'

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

/** The Model at the start of step `index`, with a new target for the form. */
const enterStep = (model: Model, form: Form, index: number, round: number): Model => {
  const step = patterns[model.pattern].steps[index]!
  return {
    ...model,
    stage: stageOf(step.phase, round),
    paused: false,
    left: step.seconds * 1000,
    stretch: model.stretch + 1,
    phase: { value: form.targetOf(step.phase), seconds: step.seconds, step: model.phase.step + 1 },
  }
}

const atRest = (model: Model, form: Form, pattern: PatternId): Model => ({
  ...model,
  pattern,
  stage: Stage.Idle(),
  paused: false,
  left: 0,
  phase: { value: form.targetOf('rest'), seconds: SETTLE_SECONDS, step: model.phase.step + 1 },
})

const done = (model: Model, form: Form, rounds: number): Model => ({
  ...model,
  stage: Stage.Done({ rounds }),
  paused: false,
  left: 0,
  phase: { value: form.targetOf('done'), seconds: SETTLE_SECONDS, step: model.phase.step + 1 },
})

export const supportLine = (support: typeof ShaderSupport.Type): string =>
  support === 'gpu'
    ? 'The orb is a shader drawn on the GPU.'
    : support === 'plain'
      ? 'No GPU shaders here: the native view draws a plain circle.'
      : 'No shader view in this app: a plain view scaled with View.animate.'

/** The form drawn: the one asked for where the GPU draws shaders, else the orb, which every phone can show. */
export const formFor = (id: FormId, support: typeof ShaderSupport.Type): Form => (support === 'gpu' ? forms[id] : forms.orb)

const BreathingProps = Schema.Struct({
  shaderSupport: ShaderSupport,
  /** What the session draws. Default the orb. */
  form: Schema.optional(FormIdSchema),
  /** The patterns to pick from, first first. One pattern shows no picker. Default box and 4-7-8. */
  patterns: Schema.optional(Schema.Array(PatternIdSchema)),
  /** A line under everything. Default: how the shader is drawn. */
  caption: Schema.optional(Schema.String),
})
type BreathingProps = typeof BreathingProps.Type

const DEFAULT_PATTERNS: ReadonlyArray<PatternId> = ['box', '478']
const formOfProps = (props: BreathingProps) => formFor(props.form ?? 'orb', props.shaderSupport)

/** The small drawing under the cue: the nose or mouth of this step, a check when done. */
const iconOf = (stage: Stage, step: BreathStep, hasIcons: boolean): ReadonlyArray<number> | undefined => {
  if (!hasIcons) return undefined
  if (stage._tag === 'Done') return CHECK
  if (stage._tag === 'Idle') return NOSE
  return step.via === 'mouth' ? MOUTH : NOSE
}

export const Breathing = Nitro.component({
  name: 'Breathing',
  props: BreathingProps,
  model: Model,
  message: BreathingMessage,
}).make({
  init: $ => ({
    pattern: ($.props.patterns ?? DEFAULT_PATTERNS)[0]!,
    stage: Stage.Idle(),
    paused: false,
    left: 0,
    stretch: 0,
    startedAt: 0,
    phase: { value: formOfProps($.props).targetOf('rest'), seconds: 0, step: 0 },
  }),
  update: {
    PickedPattern: ($, { pattern }) =>
      $.model.stage._tag === 'Idle' ? $.evolve({ pattern }) : atRest($.model, formOfProps($.props), pattern),
    PressedStart: $ =>
      $.model.stage._tag === 'Idle' || $.model.stage._tag === 'Done' ? enterStep($.model, formOfProps($.props), 0, 1) : $.model,
    PressedPause: $ =>
      !isRunning($.model)
        ? $.model
        : $.model.paused
          ? $.evolve({ paused: false, stretch: n => n + 1 })
          : // A new stretch number, so a timer message already on its way is stale.
            $.evolve({ paused: true, stretch: n => n + 1 }).run(ReadClock.make({})),
    PressedStop: $ => ($.model.stage._tag === 'Idle' ? $.model : atRest($.model, formOfProps($.props), $.model.pattern)),
    StretchStarted: ($, { stretch, at }) => (stretch === $.model.stretch ? $.evolve({ startedAt: at }) : $.model),
    StretchEnded: ($, { stretch }) => {
      const model = $.model
      if (stretch !== model.stretch || !isRunning(model)) return model
      const pattern = patterns[model.pattern]
      const round = (model.stage as { readonly round: number }).round
      const next = nextStep(pattern, stepIndexOf(model.pattern, model.stage), round)
      const form = formOfProps($.props)
      if (next.done) return done(model, form, round)
      return enterStep(model, form, next.index, next.newRound ? round + 1 : round)
    },
    Paused: ($, { at }) =>
      $.model.paused && isRunning($.model) ? $.evolve({ left: left => Math.max(0, left - (at - $.model.startedAt)) }) : $.model,
  },
  subscriptions: ({ model }) => [isRunning(model) && !model.paused && timer(model.stretch, model.left)],
  view: (h, model) => {
    const pattern = patterns[model.pattern]
    const form = formOfProps(h.props)
    const choices = h.props.patterns ?? DEFAULT_PATTERNS
    const stage = model.stage
    const step = pattern.steps[stepIndexOf(model.pattern, stage)]!
    const round = isRunning(model) ? (stage as { readonly round: number }).round : 1
    const moment = momentOf(stage)
    const color = form.colorOf(moment)
    const cue =
      stage._tag === 'Idle' ? 'Ready' : stage._tag === 'Done' ? 'Well done' : model.paused ? 'Paused' : cueOfStep(step)
    const rounds = pattern.rounds === undefined ? '' : ` of ${pattern.rounds}`
    const detail =
      stage._tag === 'Idle'
        ? `${pattern.name}. Press Start.`
        : stage._tag === 'Done'
          ? `${stage.rounds} rounds of ${pattern.name.toLowerCase()}.`
          : `${step.seconds} seconds. Round ${round}${rounds}.`
    const icon = iconOf(stage, step, pattern.steps.some(each => each.via !== undefined))
    const row = h.view.layout({ flexDirection: 'row', gap: 8 })
    return h.view.layout(Look.page).children(
      h.view.layout({ ...Look.pad, flex: 1, alignItems: 'center' }).children(
        choices.length > 1 &&
          row.children(
            ...choices.map(id =>
              Look.button(h, `breath-${id}`, patterns[id].name, BreathingMessage.PickedPattern({ pattern: id }), model.pattern === id),
            ),
          ),
        h.view.layout({ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 20 }).children(
          h.shader
            .testId('breath-orb')
            .layout({ width: form.size, height: form.size })
            // Round, so the stand-in without a shader view is a circle too.
            .style(form.round ? { cornerRadius: form.size / 2 } : {})
            .set({
              shader: form.shader,
              color,
              backdrop: Look.PAPER,
              intensity: form.intensity,
              count: form.count,
              dotSize: form.dotSize,
              paused: model.paused,
              phase: model.phase,
            }),
          h.view.layout({ alignItems: 'center', gap: 6 }).children(
            h.text
              .testId('breath-cue')
              .style({ fontSize: 30, fontWeight: 'semibold', color: form.id === 'bloom' ? color : Look.INK })
              .children(cue),
            icon !== undefined &&
              h.morph
                .testId('breath-icon')
                .layout({ width: ICON, height: ICON })
                .set({
                  morphSpring: { duration: 0.5, damping: 0.8 },
                  outline: { points: icon, stroke: stage._tag === 'Idle' ? Look.DIM : color, lineWidth: 1.6 },
                }),
            h.text.testId('breath-detail').style(Look.small).children(detail),
          ),
        ),
        row.children(
          (stage._tag === 'Idle' || stage._tag === 'Done') &&
            Look.button(h, 'breath-start', stage._tag === 'Done' ? 'Again' : 'Start', BreathingMessage.PressedStart(), true),
          isRunning(model) && Look.button(h, 'breath-pause', model.paused ? 'Resume' : 'Pause', BreathingMessage.PressedPause()),
          stage._tag !== 'Idle' && Look.button(h, 'breath-stop', 'Stop', BreathingMessage.PressedStop()),
        ),
        h.text.testId('breath-support').style(Look.small).children(h.props.caption ?? supportLine(h.props.shaderSupport)),
      ),
    )
  },
})
