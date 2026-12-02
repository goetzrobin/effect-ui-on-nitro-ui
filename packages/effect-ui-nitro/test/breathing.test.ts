/**
 * The Breathing screen on the fake phone, timed with Effect's TestClock.
 * The orb is a shader view: these tests read the phase targets it was
 * given, which should change only at phase boundaries.
 */
import { Effect, Layer } from 'effect'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it } from 'vitest'

import { Breathing } from '../playground/breathing.ts'
import type { FakePhoneOptions } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const start = (options: FakePhoneOptions = {}) =>
  Effect.gen(function* () {
    const clock = yield* Layer.build(TestClock.layer())
    const app = yield* NitroTest.mount(Breathing, { shaderSupport: options.shader ?? 'gpu' }, options).pipe(
      Effect.provideContext(clock),
    )
    /** Moves Effect's clock and lets the screen catch up. */
    const wait = (ms: number) => TestClock.adjust(ms).pipe(Effect.provideContext(clock), Effect.andThen(app.settle))
    const orb = () => app.view('breath-orb')
    const targets = () => orb().phaseTargets.map(({ target, seconds }) => [target, seconds])
    return { app, wait, orb, targets }
  })

describe('the Breathing screen', () => {
  it('box: each phase lasts 4 s, the cue follows, and the orb gets one target per phase', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, orb, targets } = yield* start()
        expect(orb().kind).toBe('ShaderView')
        expect(orb().shader).toBe('breath')
        // At rest: the orb is set small at once, and nothing runs.
        expect(targets()).toEqual([[0, 0]])
        yield* wait(10_000)
        expect(targets()).toEqual([[0, 0]])

        yield* app.press('breath-start')
        expect(app.text('breath-cue')).toBe('Breathe in')
        expect(app.text('breath-detail')).toBe('4 seconds. Round 1.')
        expect(targets()).toEqual([[0, 0], [1, 4]])

        yield* wait(3_999)
        expect(app.text('breath-cue')).toBe('Breathe in')
        expect(targets()).toHaveLength(2)
        yield* wait(1)
        expect(app.text('breath-cue')).toBe('Hold')
        yield* wait(4_000)
        expect(app.text('breath-cue')).toBe('Breathe out')
        yield* wait(4_000)
        expect(app.text('breath-cue')).toBe('Hold')
        yield* wait(4_000)
        expect(app.text('breath-cue')).toBe('Breathe in')
        expect(app.text('breath-detail')).toBe('4 seconds. Round 2.')
        expect(targets()).toEqual([[0, 0], [1, 4], [1, 4], [0, 4], [0, 4], [1, 4]])
      }),
    ))

  it('4-7-8: in for 4, hold for 7, out for 8, and no hold after breathing out', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, targets } = yield* start()
        yield* app.press('breath-478')
        yield* app.press('breath-start')
        yield* wait(4_000)
        expect(app.text('breath-detail')).toBe('7 seconds. Round 1.')
        yield* wait(6_999)
        expect(app.text('breath-cue')).toBe('Hold')
        yield* wait(1)
        expect(app.text('breath-cue')).toBe('Breathe out')
        yield* wait(8_000)
        expect(app.text('breath-cue')).toBe('Breathe in')
        expect(app.text('breath-detail')).toBe('4 seconds. Round 2.')
        expect(targets().slice(-4)).toEqual([[1, 4], [1, 7], [0, 8], [1, 4]])
      }),
    ))

  it('Pause freezes the phase and the orb where they are; Resume finishes the phase; Stop ends it all', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, orb, targets } = yield* start()
        yield* app.press('breath-start')
        yield* wait(1_500)
        yield* app.press('breath-pause')
        expect(orb().paused).toBe(true)
        expect(app.text('breath-cue')).toBe('Paused')
        expect(app.text('breath-pause')).toBe('Resume')
        yield* wait(60_000)
        expect(targets()).toHaveLength(2)

        yield* app.press('breath-pause')
        expect(orb().paused).toBe(false)
        expect(app.text('breath-cue')).toBe('Breathe in')
        // 2.5 s of the 4 s were left.
        yield* wait(2_499)
        expect(app.text('breath-cue')).toBe('Breathe in')
        yield* wait(1)
        expect(app.text('breath-cue')).toBe('Hold')
        // Pause and Resume sent no targets of their own.
        expect(targets()).toEqual([[0, 0], [1, 4], [1, 4]])

        yield* app.press('breath-stop')
        expect(app.text('breath-cue')).toBe('Ready')
        expect(targets().at(-1)).toEqual([0, 1.5])
        const count = targets().length
        yield* wait(60_000)
        expect(targets()).toHaveLength(count)
      }),
    ))

  it('Stop while paused lets the orb go again, and a new pattern while running starts from rest', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, orb, targets } = yield* start()
        yield* app.press('breath-start')
        yield* app.press('breath-pause')
        yield* app.press('breath-stop')
        expect(orb().paused).toBe(false)
        yield* app.press('breath-start')
        yield* wait(2_000)
        yield* app.press('breath-478')
        expect(app.text('breath-cue')).toBe('Ready')
        const count = targets().length
        yield* wait(60_000)
        expect(targets()).toHaveLength(count)
      }),
    ))

  it('without the shader view, the orb is a plain view scaled with View.animate over each phase', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, orb } = yield* start({ shader: 'none' })
        expect(orb().kind).toBe('View')
        expect(app.text('breath-support')).toContain('View.animate')
        yield* app.press('breath-start')
        yield* wait(4_000)
        yield* wait(4_000)
        expect(orb().animations.map(each => each.duration)).toEqual([4, 4, 4])
        expect(orb().scale.x).toBe(0.5)
      }),
    ))
})
