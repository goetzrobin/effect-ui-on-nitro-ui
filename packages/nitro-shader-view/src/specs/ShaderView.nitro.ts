import { Android, iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ShaderName } from './ShaderName'

export * from '#nitro/ShaderView'

/**
 * A view that draws one built-in fragment shader over its whole area on
 * every frame. The native side keeps the time and draws on its own frame
 * clock (MTKView on iOS, Choreographer on Android), so no JavaScript runs
 * per frame. JavaScript sets parameters, and asks for the phase to move to
 * a target over some seconds; the native side eases it there.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridShaderView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridShaderView' } })
export declare class ShaderView extends View {
  public constructor()
  /** Which built-in shader to draw. Default `noise`. */
  shader: ShaderName
  /** The shader's main colour, as 0xRRGGBBAA. A change eases there over 0.8 seconds once the view has drawn. */
  color: number
  /** What is drawn behind it, as 0xRRGGBBAA. */
  backdrop: number
  /** 0 to 1. How strong the effect is. */
  intensity: number
  /** Stops the clock and any phase easing where they are; drawing stops too. */
  paused: boolean
  /** How many dots the dot shaders draw (`sphere`: lattice points, `cube`: dots in all, about). */
  count: number
  /** A dot's radius as a share of the view's shorter side, for the dot shaders. */
  dotSize: number
  /** The dot shaders breathe slowly on their own clock (a 10 second cycle) and ignore the phase. */
  idle: boolean
  /**
   * Eases the phase from where it is now to `target` over `seconds`
   * (ease in and out). 0 seconds jumps. A new call starts from wherever
   * the phase is at that moment.
   */
  setPhaseTarget(target: number, seconds: number): void
  /**
   * True when this phone draws the shaders on the GPU: Metal on iOS, AGSL
   * (Android 13 and later). Otherwise the view draws a plain shape on its
   * own frame clock: the breath orb as a circle that grows and shrinks, the
   * others as a flat colour.
   */
  static readonly isGpu: boolean
}
