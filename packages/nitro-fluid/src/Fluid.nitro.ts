import { Android, iOS, type HybridObject } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { FluidShape, FluidSpring, FluidTransform } from './types'

export * from '#nitro/Fluid'

/**
 * Fluid motion for Nitro UI views: springs that start at the finger's
 * velocity and can be stopped mid-flight, and 3D turns with perspective.
 *
 * It takes Nitro UI's own `View` as a parameter and reaches the UIView (or
 * Android View) behind it, the way Nitro UI's views reach their children's.
 * The springs run in Core Animation on iOS and in androidx.dynamicanimation
 * on Android, so JavaScript does nothing per frame once one has started.
 *
 * See `types.ts` (`FluidApi`) for what each call does.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridFluid' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridFluid' } })
export declare class Fluid extends HybridObject {
  public constructor()
  perspective: number
  set(view: View, transform: FluidTransform): void
  spring(view: View, to: FluidTransform, spring: FluidSpring, velocity: FluidTransform, onEnd: (finished: boolean) => void): void
  stop(view: View): FluidTransform | undefined
  current(view: View): FluidTransform
  shape(view: View, shape: FluidShape, spring: FluidSpring): void
}
