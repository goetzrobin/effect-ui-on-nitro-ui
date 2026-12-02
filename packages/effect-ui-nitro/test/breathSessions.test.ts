/**
 * The breathing session with its newer patterns and forms, on the fake
 * phone under Effect's TestClock: the physiological sigh drawn as a bloom
 * (Inhale, InhaleMore, Exhale as tagged states, then Done after its rounds),
 * coherent breathing, and the dot sphere. The shader's uniforms (phase
 * target, colour, dot count and size) change only at phase boundaries.
 */
import { Effect, Layer } from 'effect'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it } from 'vitest'

import { CHECK, MOUTH, NOSE } from '../playground/breathIcons.ts'
import { forms } from '../playground/breathForms.ts'
import { nextStep, patterns } from '../playground/breathPattern.ts'
import { Breathing } from '../playground/breathing.ts'
import * as Look from '../playground/look.ts'
import { processColor } from '../src/color.ts'
import type { FakePhoneOptions } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

type Props = Parameters<typeof Breathing>[1] extends { props: infer P } ? P : never

const start = (props: Omit<Props, 'shaderSupport'>, options: FakePhoneOptions = {}) =>
  Effect.gen(function* () {
    const clock = yield* Layer.build(TestClock.layer())
    const app = yield* NitroTest.mount(Breathing, { shaderSupport: options.shader ?? 'gpu', ...props }, options).pipe(
      Effect.provideContext(clock),
    )
    const wait = (ms: number) => TestClock.adjust(ms).pipe(Effect.provideContext(clock), Effect.andThen(app.settle))
    const shape = () => app.view('breath-orb')
    const targets = () => shape().phaseTargets.map(({ target, seconds }) => [target, seconds])
    const stage = () => app.root.model()!.stage
    const icon = () => app.phone.fluid!.shapeOf(app.view('breath-icon'))
    return { app, wait, shape, targets, stage, icon }
  })

describe('the sigh pattern', () => {
  it('is in through the nose, a short second breath in, then a long breath out, for a set number of rounds', () => {
    const sigh = patterns.sigh
    expect(sigh.steps.map(step => [step.phase, step.seconds, step.via])).toEqual([
      ['inhale', 2, 'nose'],
      ['inhaleMore', 1, 'nose'],
      ['exhale', 6, 'mouth'],
    ])
    expect(sigh.rounds).toBeGreaterThanOrEqual(3)
    expect(sigh.rounds).toBeLessThanOrEqual(5)
    expect(nextStep(sigh, 2, 1)).toEqual({ index: 0, newRound: true, done: false })
    expect(nextStep(sigh, 2, sigh.rounds)).toMatchObject({ done: true })
    expect(nextStep(patterns.box, 3, 99)).toEqual({ index: 0, newRound: true, done: false })
  })

  it('coherent breathing is five and a half seconds in and five and a half out', () => {
    expect(patterns.coherent.steps.map(step => [step.phase, step.seconds])).toEqual([
      ['inhale', 5.5],
      ['exhale', 5.5],
    ])
  })
})

describe('Flower breathing: the sigh as a bloom', () => {
  it('goes Inhale, InhaleMore, Exhale each round with the right lengths and cues, then Done with a check', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, shape, stage, icon } = yield* start({ form: 'bloom', patterns: ['sigh'] })
        expect(shape().shader).toBe('bloom')
        expect(app.has('breath-sigh')).toBe(false)
        expect(stage()).toEqual({ _tag: 'Idle' })
        yield* app.press('breath-start')
        const rounds = patterns.sigh.rounds!
        for (let round = 1; round <= rounds; round++) {
          expect(stage()).toEqual({ _tag: 'Inhale', round })
          expect(app.text('breath-cue')).toBe('Inhale')
          expect(icon()?.points).toEqual(NOSE)
          expect(app.text('breath-detail')).toBe(`2 seconds. Round ${round} of ${rounds}.`)
          yield* wait(1_999)
          expect(stage()._tag).toBe('Inhale')
          yield* wait(1)
          expect(stage()).toEqual({ _tag: 'InhaleMore', round })
          expect(app.text('breath-cue')).toBe('Inhale a bit more')
          yield* wait(1_000)
          expect(stage()).toEqual({ _tag: 'Exhale', round })
          expect(app.text('breath-cue')).toBe('Exhale slowly')
          expect(icon()?.points).toEqual(MOUTH)
          yield* wait(5_999)
          expect(stage()._tag).toBe('Exhale')
          yield* wait(1)
        }
        expect(stage()).toEqual({ _tag: 'Done', rounds })
        expect(app.text('breath-cue')).toBe('Well done')
        expect(icon()?.points).toEqual(CHECK)
        expect(app.text('breath-start')).toBe('Again')
        // Done stays done: no timer runs.
        yield* wait(60_000)
        expect(stage()).toEqual({ _tag: 'Done', rounds })
      }),
    ))

  it('sends the bloom one target and one tint per phase, and nothing in between', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, shape, targets } = yield* start({ form: 'bloom', patterns: ['sigh'] })
        const tints = () => shape().colorSets
        expect(targets()).toEqual([[0, 0]])
        const before = tints().length
        yield* app.press('breath-start')
        // Each step: one target, the flower's openness for that kind of step.
        expect(targets().at(-1)).toEqual([0.35, 2])
        yield* wait(500)
        yield* wait(500)
        expect(targets()).toHaveLength(2)
        yield* wait(1_000)
        expect(targets().at(-1)).toEqual([0.6, 1])
        yield* wait(1_000)
        expect(targets().at(-1)).toEqual([1, 6])
        for (let i = 0; i < 12; i++) yield* wait(500)
        expect(targets()).toEqual([[0, 0], [0.35, 2], [0.6, 1], [1, 6], [0.35, 2]])
        // The tint changed once per phase: sea green, ochre, slate blue, then sea green again.
        expect(tints().slice(before)).toEqual([Look.SEA, Look.OCHRE, Look.SLATE, Look.SEA].map(each => processColor(each)))
      }),
    ))

  it('ends gathered in: the last target is the closed flower', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, targets } = yield* start({ form: 'bloom', patterns: ['sigh'] })
        yield* app.press('breath-start')
        yield* wait(9_000 * patterns.sigh.rounds!)
        expect(targets().at(-1)).toEqual([0, 1.5])
        expect(targets()).toHaveLength(1 + 3 * patterns.sigh.rounds! + 1)
      }),
    ))
})

describe('Dot sphere: box and 4-7-8 on a sphere of dots', () => {
  it('draws the sphere shader with its dot count and size, set once', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, shape, targets } = yield* start({ form: 'sphere' })
        expect(shape().shader).toBe('sphere')
        expect(shape().count).toBe(forms.sphere.count)
        expect(shape().dotSize).toBe(forms.sphere.dotSize)
        const log = () => app.phone.log.filter(line => line.startsWith(`#${shape().id} `))
        const quiet = log().length
        const colors = shape().colorSets.length
        yield* app.press('breath-start')
        for (let i = 0; i < 32; i++) yield* wait(500)
        // Four phases of box: four targets, and no colour, count or size sent again.
        expect(targets()).toEqual([[0, 0], [1, 4], [1, 4], [0, 4], [0, 4], [1, 4]])
        expect(shape().colorSets).toHaveLength(colors)
        expect(log().slice(quiet).every(line => line.includes('setPhaseTarget'))).toBe(true)
      }),
    ))

  it('without GPU shaders, the orb stands in', () =>
    run(
      Effect.gen(function* () {
        const { shape } = yield* start({ form: 'sphere' }, { shader: 'plain' })
        expect(shape().shader).toBe('breath')
      }),
    ))
})
