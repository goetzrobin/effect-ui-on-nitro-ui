/**
 * A Fluid module for tests in Node. It plays each spring with the same
 * equation the Swift does (`springProgress`), on a clock the test moves, so
 * a test can stop a spring halfway and see where the view was.
 *
 * - `springs` holds every spring started, with the velocity it was given and
 *   the relative velocity each part started at.
 * - A spring ends after its `duration`, on the first `tick()` at or past it.
 *   A spring with nothing to move ends on the next `tick()`, not inside
 *   `spring()`, as Core Animation does.
 * - `log` has one line per call, for tests that care about order.
 */
import { springProgress } from '../motion'
import { CHANNELS, type FluidApi, type FluidShape, type FluidSpring, type FluidTransform, IDENTITY } from '../types'

export interface FakeSpring<V> {
  readonly view: V
  readonly from: FluidTransform
  readonly to: FluidTransform
  readonly spring: FluidSpring
  /** As given: each part per second. */
  readonly velocity: FluidTransform
  /** Each part's velocity over its own distance, as Core Animation takes it. 0 where a part does not move. */
  readonly relative: FluidTransform
  /** Milliseconds on the fake clock. */
  readonly startedAt: number
  state: 'running' | 'finished' | 'stopped'
}

/** A `shape` call: the outline it turned from (none the first time) and to. */
export interface FakeShape<V> {
  readonly view: V
  readonly from: FluidShape | undefined
  readonly to: FluidShape
  readonly spring: FluidSpring
}

export interface FakeFluidOptions {
  /** Milliseconds. When not given, the fake keeps its own clock and `advance` moves it. */
  readonly now?: () => number
}

const round = (n: number) => Math.round(n * 1000) / 1000
const show = (t: FluidTransform) => CHANNELS.map(key => round(t[key])).join(', ')

export class FakeFluid<V extends object = object> implements FluidApi<V> {
  perspective = 800
  readonly springs: Array<FakeSpring<V>> = []
  readonly log: Array<string> = []
  /** Every `shape` call, first first. */
  readonly shapes: Array<FakeShape<V>> = []
  readonly #outlines = new WeakMap<V, FluidShape>()
  readonly #models = new WeakMap<V, FluidTransform>()
  readonly #running = new Map<V, { spring: FakeSpring<V>; onEnd: (finished: boolean) => void }>()
  readonly #now: () => number
  #clock = 0

  constructor(options: FakeFluidOptions = {}) {
    this.#now = options.now ?? (() => this.#clock)
  }

  /** Moves the fake's own clock and ends the springs that are due. */
  advance(ms: number): void {
    this.#clock += ms
    this.tick()
  }

  /** Ends each spring whose duration has passed on the clock. */
  tick(): void {
    const now = this.#now()
    for (const [view, run] of [...this.#running]) {
      const moves = CHANNELS.some(key => run.spring.from[key] !== run.spring.to[key])
      const ends = moves ? run.spring.startedAt + run.spring.spring.duration * 1000 : run.spring.startedAt
      if (now >= ends && this.#running.get(view) === run) this.#end(view, true)
    }
  }

  /** The spring running on the view now, if any. */
  running(view: V): FakeSpring<V> | undefined {
    return this.#running.get(view)?.spring
  }

  set(view: V, transform: FluidTransform): void {
    this.#end(view, false)
    this.#models.set(view, { ...transform })
    this.log.push(`set(${show(transform)})`)
  }

  spring(view: V, to: FluidTransform, spring: FluidSpring, velocity: FluidTransform, onEnd: (finished: boolean) => void): void {
    const from = this.current(view)
    this.#end(view, false)
    const relative = { ...IDENTITY }
    for (const key of CHANNELS) {
      const distance = to[key] - from[key]
      relative[key] = Math.abs(distance) < 1e-9 ? 0 : velocity[key] / distance
    }
    const made: FakeSpring<V> = {
      view,
      from,
      to: { ...to },
      spring: { ...spring },
      velocity: { ...velocity },
      relative,
      startedAt: this.#now(),
      state: 'running',
    }
    this.springs.push(made)
    this.#models.set(view, { ...to })
    this.#running.set(view, { spring: made, onEnd })
    this.log.push(`spring(${show(from)} -> ${show(to)}, velocity ${show(velocity)})`)
  }

  stop(view: V): FluidTransform | undefined {
    if (!this.#running.has(view)) return undefined
    const now = this.current(view)
    this.#models.set(view, now)
    this.#end(view, false)
    this.log.push(`stop() at ${show(now)}`)
    return now
  }

  current(view: V): FluidTransform {
    const run = this.#running.get(view)
    if (run === undefined) return { ...(this.#models.get(view) ?? IDENTITY) }
    const { from, to, spring, relative, startedAt } = run.spring
    const seconds = (this.#now() - startedAt) / 1000
    const at = { ...IDENTITY }
    for (const key of CHANNELS) {
      at[key] = from[key] + (to[key] - from[key]) * springProgress(seconds, spring.duration, spring.dampingRatio, relative[key])
    }
    return at
  }

  shape(view: V, shape: FluidShape, spring: FluidSpring): void {
    const from = this.#outlines.get(view)
    if (from !== undefined && from.points.length !== shape.points.length) {
      throw new Error(`shape: an outline must have the same number of points as the last (${from.points.length / 2}, not ${shape.points.length / 2})`)
    }
    const to = { ...shape, points: [...shape.points] }
    this.#outlines.set(view, to)
    this.shapes.push({ view, from, to, spring: { ...spring } })
    this.log.push(`shape(${shape.points.length / 2} points)`)
  }

  /** The outline the view was last given. */
  shapeOf(view: V): FluidShape | undefined {
    return this.#outlines.get(view)
  }

  #end(view: V, finished: boolean): void {
    const run = this.#running.get(view)
    if (run === undefined) return
    this.#running.delete(view)
    run.spring.state = finished ? 'finished' : 'stopped'
    run.onEnd(finished)
  }
}
