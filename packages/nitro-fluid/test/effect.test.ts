import { Effect, Fiber } from 'effect'
import { describe, expect, it } from 'vitest'

import { FluidMotion, TestFluid } from '../src/effect'
import { transform } from '../src/types'

/** Lets other fibers run. */
const settle = Effect.promise(() => new Promise<void>(resolve => setTimeout(resolve, 0)))

const run = <A>(body: Effect.Effect<A, never, FluidMotion | TestFluid>) =>
  Effect.runPromise(body.pipe(Effect.provide(FluidMotion.Test)))

describe('FluidMotion', () => {
  it('a spring succeeds when it settles; parts left out keep their value', () =>
    run(
      Effect.gen(function* () {
        const motion = yield* FluidMotion
        const { fake } = yield* TestFluid
        const view = {}
        yield* motion.set(view, { y: 50, scale: 0.9 })
        const fiber = yield* motion.spring(view, { x: 200 }, { velocity: { x: 800 } }).pipe(Effect.forkChild)
        yield* settle
        expect(fake.springs[0]!.to).toEqual(transform({ x: 200, y: 50, scale: 0.9 }))
        expect(fake.springs[0]!.relative.x).toBe(4)
        fake.advance(500)
        const end = yield* Fiber.join(fiber)
        expect(end).toEqual({ finished: true, at: transform({ x: 200, y: 50, scale: 0.9 }) })
      }),
    ))

  it('interrupting the fiber stops the spring; the view stays where it was on screen', () =>
    run(
      Effect.gen(function* () {
        const motion = yield* FluidMotion
        const { fake } = yield* TestFluid
        const view = {}
        const fiber = yield* motion.spring(view, { y: 400 }).pipe(Effect.forkChild)
        yield* settle
        fake.advance(80)
        yield* Fiber.interrupt(fiber)
        expect(fake.springs[0]!.state).toBe('stopped')
        const at = fake.current(view).y
        expect(at).toBeGreaterThan(0)
        expect(at).toBeLessThan(400)
        fake.advance(1000)
        expect(fake.current(view).y).toBe(at)
      }),
    ))

  it('a spring something else stops succeeds as not finished, with where it stopped', () =>
    run(
      Effect.gen(function* () {
        const motion = yield* FluidMotion
        const { fake } = yield* TestFluid
        const view = {}
        const fiber = yield* motion.spring(view, { x: -300 }).pipe(Effect.forkChild)
        yield* settle
        fake.advance(100)
        const stopped = yield* motion.stop(view)
        const end = yield* Fiber.join(fiber)
        expect(end.finished).toBe(false)
        expect(end.at).toEqual(stopped)
        expect(end.at.x).toBeLessThan(0)
        expect(end.at.x).toBeGreaterThan(-300)
      }),
    ))
})
