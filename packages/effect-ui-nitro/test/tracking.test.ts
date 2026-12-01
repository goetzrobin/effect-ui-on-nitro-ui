/**
 * The Tracking screen (multiple object tracking) on the fake phone. Effect's
 * TestClock times the phases; the fake phone's frames move the dots, which
 * the screen does by calling setTranslation, with no draw per frame.
 */
import { Effect, Layer } from 'effect'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it } from 'vitest'

import { CALM } from '../playground/breathing.ts'
import * as Look from '../playground/look.ts'
import { ARENA, CUE_MS, levelOf, makeWorld, RADIUS, TRACK_MS, targetsFor } from '../playground/mot.ts'
import { roundSeed, Tracking } from '../playground/tracking.ts'
import { processColor } from '../src/color.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const SEED = 5

const start = () =>
  Effect.gen(function* () {
    const clock = yield* Layer.build(TestClock.layer())
    const app = yield* NitroTest.mount(Tracking, { seed: SEED }).pipe(Effect.provideContext(clock))
    const wait = (ms: number) => TestClock.adjust(ms).pipe(Effect.provideContext(clock), Effect.andThen(app.settle))
    const dot = (index: number) => app.view(`mot-dot-${index}`)
    const dots = (count: number) => Array.from({ length: count }, (_, index) => dot(index))
    const where = (count: number) => dots(count).map(view => ({ ...view.translation }))
    /** `count` frames of `ms` each on the phone, then a settle. */
    const frames = (count: number, ms = 16) =>
      Effect.gen(function* () {
        for (let i = 0; i < count; i++) app.phone.frame(ms)
        yield* app.settle
      })
    return { app, wait, dot, dots, where, frames }
  })

const ink = processColor(Look.INK)
const calm = processColor(CALM)

describe('the Tracking screen', () => {
  it('a round: targets flash, every dot wanders for 8 s inside the box, then picking every target goes up a level', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, dot, dots, where, frames } = yield* start()
        const config = levelOf(1)
        const seed = roundSeed(SEED, 1)
        const targets = targetsFor(seed, config)
        expect(app.text('mot-status')).toBe('Level 1: 8 dots, 3 to follow. Press Start.')

        yield* app.press('mot-start')
        expect(app.text('mot-status')).toBe('Watch the 3 marked dots.')
        expect(dots(config.dots).map(view => view.backgroundColor)).toEqual(
          Array.from({ length: config.dots }, (_, index) => (targets.includes(index) ? calm : ink)),
        )
        // Placed where the round's world starts, and still during the cue.
        yield* frames(3)
        const placed = makeWorld(seed, config).dots.map(each => ({ x: each.x - RADIUS, y: each.y - RADIUS, z: 0 }))
        expect(where(config.dots)).toEqual(placed)
        // The flash: target dots turn plain for a moment.
        yield* wait(250)
        expect(dot(targets[0]!).backgroundColor).toBe(ink)

        yield* wait(CUE_MS - 250)
        expect(app.text('mot-status')).toBe('Keep your eyes on them.')
        expect(dots(config.dots).every(view => view.backgroundColor === ink)).toBe(true)
        const draws = app.handle.stats.commits
        for (let i = 0; i < 60; i++) {
          yield* frames(1)
          for (const at of where(config.dots)) {
            expect(at.x).toBeGreaterThanOrEqual(0)
            expect(at.y).toBeGreaterThanOrEqual(0)
            expect(at.x).toBeLessThanOrEqual(ARENA - 2 * RADIUS)
            expect(at.y).toBeLessThanOrEqual(ARENA - 2 * RADIUS)
          }
        }
        expect(where(config.dots)).not.toEqual(placed)
        // A second of motion and the meter's readings, but no draw per frame.
        expect(app.handle.stats.commits - draws).toBeLessThan(10)
        // A tap while the dots move picks nothing.
        yield* app.press(`mot-dot-${targets[0]}`)
        expect(dot(targets[0]!).backgroundColor).toBe(ink)

        yield* wait(TRACK_MS)
        expect(app.text('mot-status')).toBe('Tap the 3 dots you followed.')
        const stopped = where(config.dots)
        yield* frames(10)
        expect(where(config.dots)).toEqual(stopped)

        for (const index of targets) yield* app.press(`mot-dot-${index}`)
        expect(app.text('mot-status')).toBe('3 of 3 found. Level 2 next.')
        expect(app.text('mot-start')).toBe('Next round')
        expect(targets.every(index => dot(index).backgroundColor === calm)).toBe(true)

        yield* app.press('mot-start')
        expect(app.text('mot-status')).toBe(`Watch the ${levelOf(2).targets} marked dots.`)
        expect(app.has(`mot-dot-${levelOf(2).dots - 1}`)).toBe(true)
      }),
    ))

  it('a tap picks a dot and a second tap lets it go; a miss goes down a level, but not below 1', () =>
    run(
      Effect.gen(function* () {
        const { app, wait } = yield* start()
        const targets = targetsFor(roundSeed(SEED, 1), levelOf(1))
        const others = [0, 1, 2, 3, 4, 5, 6, 7].filter(index => !targets.includes(index))
        yield* app.press('mot-start')
        yield* wait(CUE_MS + TRACK_MS)
        yield* app.press(`mot-dot-${others[0]}`)
        expect(app.view(`mot-dot-${others[0]}`).backgroundColor).toBe(calm)
        yield* app.press(`mot-dot-${others[0]}`)
        expect(app.view(`mot-dot-${others[0]}`).backgroundColor).toBe(ink)
        yield* app.press(`mot-dot-${targets[0]}`)
        yield* app.press(`mot-dot-${others[1]}`)
        yield* app.press(`mot-dot-${others[2]}`)
        expect(app.text('mot-status')).toBe('1 of 3 found. Level 1 next.')
        expect(app.text('mot-total')).toBe('Found so far: 1 of 3.')
      }),
    ))

  it('counts dropped frames while the dots move', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, frames } = yield* start()
        yield* app.press('mot-start')
        yield* wait(CUE_MS)
        yield* frames(20)
        yield* frames(1, 70)
        yield* frames(20)
        expect(app.text('mot-meter')).toBe('Dropped frames: 1. Longest frame: 70 ms.')
      }),
    ))
})
