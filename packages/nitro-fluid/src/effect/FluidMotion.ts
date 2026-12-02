/**
 * FluidMotion: the Fluid module as an Effect service, for motion started
 * from Effect code (a Command, a Mount) rather than from the host.
 *
 * The part Effect adds is interruption. A spring is an Effect that ends when
 * the spring settles. Interrupt the fiber, because a finger came down or the
 * screen went away, and the spring stops where it is on screen, which is
 * where the next gesture should start from.
 *
 *   const end = yield* motion.spring(view, { y: 0 }, { velocity: { y: -1200 } })
 *
 * The module is created when the layer is built. Parts of a transform that
 * are left out keep the value the view has now.
 */
import { Context, Effect, Layer } from 'effect'
import { FakeFluid } from '../testing/FakeFluid'
import { type FluidApi, type FluidSpring, type FluidTransform, velocity as still } from '../types'

/** How a spring ended: it settled (`finished`), or something else stopped it. `at` is where the view was then. */
export interface SpringEnd {
  readonly finished: boolean
  readonly at: FluidTransform
}

export interface FluidMotionShape {
  readonly set: (view: object, transform: Partial<FluidTransform>) => Effect.Effect<void>
  /**
   * Springs the view to `to`, starting at `velocity` (each part per
   * second). Succeeds when it ends. Interrupting it stops the spring and
   * leaves the view where it is on screen.
   */
  readonly spring: (
    view: object,
    to: Partial<FluidTransform>,
    options?: { readonly spring?: FluidSpring; readonly velocity?: Partial<FluidTransform> },
  ) => Effect.Effect<SpringEnd>
  /** Stops a running spring. Where the view was, or undefined when nothing ran. */
  readonly stop: (view: object) => Effect.Effect<FluidTransform | undefined>
  readonly current: (view: object) => Effect.Effect<FluidTransform>
}

export const DEFAULT_FLUID_SPRING: FluidSpring = { duration: 0.5, dampingRatio: 0.8 }

/** The fake behind `FluidMotion.Test`, so a test can move its clock and read the springs. */
export class TestFluid extends Context.Service<TestFluid, { readonly fake: FakeFluid }>()('nitro-fluid/TestFluid') {
  static readonly layer: Layer.Layer<TestFluid> = Layer.sync(TestFluid, () => ({ fake: new FakeFluid() }))
}

const make = (api: FluidApi): FluidMotionShape => {
  const whole = (view: object, parts: Partial<FluidTransform>): FluidTransform => ({ ...api.current(view), ...parts })
  return {
    set: (view, parts) => Effect.sync(() => api.set(view, whole(view, parts))),
    spring: (view, parts, options = {}) =>
      Effect.callback<SpringEnd>(resume => {
        const to = whole(view, parts)
        api.spring(view, to, options.spring ?? DEFAULT_FLUID_SPRING, still(options.velocity), finished => {
          resume(Effect.succeed({ finished, at: finished ? to : api.current(view) }))
        })
        return Effect.sync(() => {
          api.stop(view)
        })
      }),
    stop: view => Effect.sync(() => api.stop(view)),
    current: view => Effect.sync(() => api.current(view)),
  }
}

export class FluidMotion extends Context.Service<FluidMotion, FluidMotionShape>()('nitro-fluid/FluidMotion') {
  /** A layer over any Fluid: the native one (`nitro-fluid/effect/live`) or a fake. */
  static layer(make_: () => FluidApi): Layer.Layer<FluidMotion> {
    return Layer.sync(FluidMotion, () => make(make_()))
  }

  /** A layer over FakeFluid. It also provides TestFluid, so a test can move the clock. */
  static readonly Test: Layer.Layer<FluidMotion | TestFluid> = Layer.effect(
    FluidMotion,
    Effect.gen(function* () {
      return make((yield* TestFluid).fake)
    }),
  ).pipe(Layer.provideMerge(TestFluid.layer))
}
