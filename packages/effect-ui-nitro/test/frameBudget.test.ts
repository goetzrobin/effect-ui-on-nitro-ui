/**
 * FrameBudget: big work split across frames, applied chunk by chunk
 * (progressive), all at once at the end (atomic), or in one go (none).
 *
 * The fake phone's clock only moves when a test says so. Each item's
 * compute moves it 3 ms, and the budget is 8 ms, so a chunk is 3 items.
 */
import { Effect, Fiber } from 'effect'
import { describe, expect, it } from 'vitest'

import { FrameBudget, type Mode } from '../src/FrameBudget.ts'
import { makeFakePhone } from '../src/testing/FakeNitro.ts'
import { settle } from '../src/testing/NitroTest.ts'

const setup = (mode: Mode) => {
  const phone = makeFakePhone()
  const budget = FrameBudget.make(phone, { mode, budgetMs: 8 })
  const applied: Array<ReadonlyArray<number>> = []
  const discarded: Array<ReadonlyArray<number>> = []
  const work = budget.run({
    items: Array.from({ length: 10 }, (_, index) => index),
    compute: item => {
      phone.advance(3)
      return item * 10
    },
    apply: results => Effect.sync(() => void applied.push(results)),
    discard: partial => Effect.sync(() => void discarded.push(partial)),
  })
  return { phone, work, applied, discarded }
}

const tens = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => (from + index) * 10)

describe('FrameBudget', () => {
  it('progressive: applies each chunk as it is ready, one chunk per frame', async () => {
    const { phone, work, applied } = setup('progressive')
    const fiber = Effect.runFork(work)
    await Effect.runPromise(settle)
    expect(applied).toEqual([tens(0, 3)])
    expect(phone.pendingFrames()).toBe(1)
    for (let frame = 0; frame < 3; frame++) {
      phone.frame()
      await Effect.runPromise(settle)
    }
    expect(applied).toEqual([tens(0, 3), tens(3, 6), tens(6, 9), tens(9, 10)])
    const report = await Effect.runPromise(Fiber.join(fiber))
    expect(report).toEqual({ mode: 'progressive', items: 10, chunks: 4, frames: 3, completed: true })
  })

  it('waits for a frame, not for microtasks or timers', async () => {
    const { phone, work, applied } = setup('progressive')
    Effect.runFork(work)
    for (let round = 0; round < 5; round++) await Effect.runPromise(settle)
    expect(applied).toHaveLength(1)
    phone.frame()
    await Effect.runPromise(settle)
    expect(applied).toHaveLength(2)
  })

  it('atomic: computes in chunks across frames and applies everything once, at the end', async () => {
    const { phone, work, applied } = setup('atomic')
    const fiber = Effect.runFork(work)
    await Effect.runPromise(settle)
    expect(applied).toEqual([])
    phone.frame()
    await Effect.runPromise(settle)
    phone.frame()
    await Effect.runPromise(settle)
    expect(applied).toEqual([])
    phone.frame()
    await Effect.runPromise(settle)
    expect(applied).toEqual([tens(0, 10)])
    expect(await Effect.runPromise(Fiber.join(fiber))).toMatchObject({ chunks: 4, frames: 3, completed: true })
  })

  it('atomic, stopped between chunks: nothing is applied, the partial work is discarded, no frame is left waiting', async () => {
    const { phone, work, applied, discarded } = setup('atomic')
    const fiber = Effect.runFork(work)
    await Effect.runPromise(settle)
    phone.frame()
    await Effect.runPromise(settle)
    await Effect.runPromise(Fiber.interrupt(fiber))
    expect(applied).toEqual([])
    expect(discarded).toEqual([tens(0, 6)])
    expect(phone.pendingFrames()).toBe(0)
  })

  it('progressive, stopped between chunks: chunks already applied stay, no more come', async () => {
    const { phone, work, applied, discarded } = setup('progressive')
    const fiber = Effect.runFork(work)
    await Effect.runPromise(settle)
    await Effect.runPromise(Fiber.interrupt(fiber))
    expect(phone.pendingFrames()).toBe(0)
    phone.frame()
    await Effect.runPromise(settle)
    expect(applied).toEqual([tens(0, 3)])
    expect(discarded).toEqual([])
  })

  it('none: everything in one turn, over budget, with no frame', async () => {
    const { phone, work, applied } = setup('none')
    const report = await Effect.runPromise(work)
    expect(applied).toEqual([tens(0, 10)])
    expect(phone.pendingFrames()).toBe(0)
    expect(report).toEqual({ mode: 'none', items: 10, chunks: 1, frames: 0, completed: true })
  })

  it('a screen picks its own mode for one run, over the default', async () => {
    const phone = makeFakePhone()
    const budget = FrameBudget.make(phone, { mode: 'progressive', budgetMs: 8 })
    const applied: Array<number> = []
    await Effect.runPromise(
      budget.run({
        mode: 'none',
        items: [1, 2, 3],
        compute: item => {
          phone.advance(20)
          return item
        },
        apply: results => Effect.sync(() => void applied.push(results.length)),
      }),
    )
    expect(applied).toEqual([3])
  })
})
