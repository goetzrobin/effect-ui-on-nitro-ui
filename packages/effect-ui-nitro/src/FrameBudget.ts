/**
 * Splits big work across frames.
 *
 * In Nitro UI, JavaScript runs on the main thread, the same thread UIKit
 * draws and scrolls on. While JavaScript runs, the screen cannot change. A
 * frame is about 16.7 ms at 60 Hz and 8.3 ms at 120 Hz, so work longer than
 * that makes the screen stutter.
 *
 * `run` computes items one by one until the frame's budget is used, then
 * waits for the next frame with `requestAnimationFrame` before it goes on.
 * Waiting on a microtask would not help: microtasks run before the phone
 * gets the thread back, so nothing would be drawn in between.
 *
 * Three modes:
 *
 * - `progressive`: each chunk is applied as soon as it is computed. The
 *   screen fills in over several frames.
 * - `atomic`: chunks are computed over several frames, kept aside, and
 *   applied together once the last one is done. If the work is stopped
 *   first (its fiber interrupted), nothing is applied and `discard` gets
 *   what was computed. Built on `Effect.acquireUseRelease`: the release
 *   step sees the Exit and applies or discards.
 * - `none`: everything is computed and applied in one turn. For comparison.
 *
 * The fiber can be interrupted at every wait between chunks. A chunk itself
 * is plain synchronous code and runs to its end.
 *
 * Provide it with `FrameBudget.layer(clock, options)`. A screen can pass
 * `mode` to one `run` to choose for itself.
 */
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'

export type Mode = 'progressive' | 'atomic' | 'none'

export const modes: ReadonlyArray<Mode> = ['progressive', 'atomic', 'none']

/** What FrameBudget needs from the phone. `Natives` has it. */
export interface FrameClock {
  now(): number
  requestAnimationFrame(callback: (time: number) => void): number
  cancelAnimationFrame(id: number): void
}

export interface Work<A, B, E = never, R = never> {
  readonly items: ReadonlyArray<A>
  readonly compute: (item: A, index: number) => B
  /** Progressive: once per chunk with that chunk's results. Atomic and none: once, with all of them. */
  readonly apply: (results: ReadonlyArray<B>) => Effect.Effect<void, E, R>
  /** Atomic only: what was computed, when the work stopped before the end. */
  readonly discard?: ((partial: ReadonlyArray<B>) => Effect.Effect<void>) | undefined
  /** Overrides the service's mode for this run. */
  readonly mode?: Mode | undefined
  /** Milliseconds of work per frame. Overrides the service's. */
  readonly budgetMs?: number | undefined
}

export interface Report {
  readonly mode: Mode
  readonly items: number
  /** How many pieces the work was cut into. */
  readonly chunks: number
  /** How many frames it waited for. */
  readonly frames: number
  readonly completed: boolean
}

export interface Options {
  readonly mode?: Mode | undefined
  /**
   * Milliseconds of work per frame. Default 6: under a 120 Hz frame (8.3
   * ms), leaving room for the draw that follows.
   */
  readonly budgetMs?: number | undefined
}

export interface FrameBudgetShape {
  readonly mode: Mode
  readonly budgetMs: number
  /** Waits for the next frame. Interruptible: the frame request is cancelled. */
  readonly nextFrame: Effect.Effect<number>
  readonly run: <A, B, E, R>(work: Work<A, B, E, R>) => Effect.Effect<Report, E, R>
}

const make = (clock: FrameClock, options: Options = {}): FrameBudgetShape => {
  const defaultMode = options.mode ?? 'progressive'
  const defaultBudget = options.budgetMs ?? 6

  const nextFrame: Effect.Effect<number> = Effect.callback<number>(resume => {
    const id = clock.requestAnimationFrame(time => resume(Effect.succeed(time)))
    return Effect.sync(() => clock.cancelAnimationFrame(id))
  })

  const run = <A, B, E, R>(work: Work<A, B, E, R>): Effect.Effect<Report, E, R> => {
    const mode = work.mode ?? defaultMode
    const budget = work.budgetMs ?? defaultBudget
    const { items, compute } = work

    if (mode === 'none') {
      return Effect.suspend(() => {
        const results = items.map(compute)
        return Effect.as(work.apply(results), { mode, items: items.length, chunks: 1, frames: 0, completed: true })
      })
    }

    /** Computes into `into` until the budget is used. Returns the index to go on from. */
    const chunk = (from: number, into: Array<B>): number => {
      const start = clock.now()
      let index = from
      do {
        into.push(compute(items[index]!, index))
        index++
      } while (index < items.length && clock.now() - start < budget)
      return index
    }

    if (mode === 'progressive') {
      return Effect.gen(function* () {
        let index = 0
        let chunks = 0
        let frames = 0
        while (index < items.length) {
          const results: Array<B> = []
          index = chunk(index, results)
          chunks++
          yield* work.apply(results)
          if (index < items.length) {
            yield* nextFrame
            frames++
          }
        }
        return { mode, items: items.length, chunks, frames, completed: true }
      })
    }

    // Atomic.
    type State = { readonly results: Array<B>; chunks: number; frames: number }
    return Effect.acquireUseRelease(
      Effect.sync((): State => ({ results: [], chunks: 0, frames: 0 })),
      state =>
        Effect.gen(function* () {
          let index = 0
          while (index < items.length) {
            index = chunk(index, state.results)
            state.chunks++
            if (index < items.length) {
              yield* nextFrame
              state.frames++
            }
          }
          const report: Report = { mode, items: items.length, chunks: state.chunks, frames: state.frames, completed: true }
          return report
        }),
      (state, exit) =>
        Exit.isSuccess(exit)
          ? work.apply(state.results)
          : (work.discard?.(state.results) ?? Effect.void),
    )
  }

  return { mode: defaultMode, budgetMs: defaultBudget, nextFrame, run }
}

export class FrameBudget extends Context.Service<FrameBudget, FrameBudgetShape>()('effect-ui-nitro/FrameBudget') {
  static readonly make = make
  static readonly layer = (clock: FrameClock, options?: Options): Layer.Layer<FrameBudget> =>
    Layer.succeed(FrameBudget, make(clock, options))
}
