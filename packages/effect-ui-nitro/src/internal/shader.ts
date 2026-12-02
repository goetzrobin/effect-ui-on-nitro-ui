/**
 * What the host does with a `shader` element's props.
 *
 * With nitro-shader-view in the app, each prop is one call on its view, and
 * the view draws on its own clock. Without it, the host stands in a plain
 * view: the colour fills it, and a phase target scales it with
 * `View.animate`, an animation UIKit runs with no JavaScript per frame. A
 * `breath` element styled as a circle then still grows and shrinks.
 */
import { processColor } from '../color.ts'
import type * as Nitro from '../Nitro.ts'
import { AnimationCurve, type NAnimator, type Natives, type NShaderView, type NView, type ShaderName } from '../nitro/types.ts'

/** Props of a `shader` element the host hands to the driver. */
export const SHADER_KEYS: ReadonlyArray<string> = ['shader', 'color', 'backdrop', 'intensity', 'paused', 'phase', 'count', 'dotSize', 'idle']

export interface ShaderDriver {
  readonly set: (name: string, value: unknown, previous: unknown) => void
}

/** A new step, or the first target. A redraw with the same step sends nothing. */
const isNewTarget = (value: unknown, previous: unknown): value is Nitro.PhaseTarget =>
  value !== undefined && (previous === undefined || (previous as Nitro.PhaseTarget).step !== (value as Nitro.PhaseTarget).step)

export const realShader = (view: NShaderView): ShaderDriver => ({
  set: (name, value, previous) => {
    switch (name) {
      case 'shader':
        view.shader = (value as ShaderName | undefined) ?? 'noise'
        return
      case 'color':
        view.color = value === undefined ? 0x111111ff : processColor(value as string)
        return
      case 'backdrop':
        view.backdrop = value === undefined ? 0xffffffff : processColor(value as string)
        return
      case 'intensity':
        view.intensity = (value as number | undefined) ?? 1
        return
      case 'paused':
        view.paused = (value as boolean | undefined) ?? false
        return
      case 'phase':
        if (isNewTarget(value, previous)) view.setPhaseTarget(value.value, value.seconds)
        return
      case 'count':
        view.count = (value as number | undefined) ?? 300
        return
      case 'dotSize':
        view.dotSize = (value as number | undefined) ?? 0.012
        return
      case 'idle':
        view.idle = (value as boolean | undefined) ?? false
        return
    }
  },
})

/** The scale a plain stand-in has at a phase: half size at 0, full at 1. */
export const plainScale = (phase: number): number => 0.5 + 0.5 * Math.min(1, Math.max(0, phase))

export const plainShader = (view: NView, natives: Natives): ShaderDriver => {
  let shader: ShaderName = 'noise'
  let intensity = 1
  let paused = false
  let animation: { readonly animator: NAnimator; until: number; left: number } | undefined
  const look = () => {
    view.opacity = shader === 'breath' ? 1 : 0.15 + 0.35 * intensity
  }
  const running = () => animation !== undefined && (paused ? animation.left > 0 : natives.now() < animation.until)
  return {
    set: (name, value, previous) => {
      switch (name) {
        case 'shader':
          shader = (value as ShaderName | undefined) ?? 'noise'
          look()
          return
        case 'color':
          view.setBackgroundColor(value === undefined ? undefined : processColor(value as string))
          return
        case 'intensity':
          intensity = (value as number | undefined) ?? 1
          look()
          return
        case 'paused': {
          const next = (value as boolean | undefined) ?? false
          if (next === paused) return
          if (next && running()) {
            animation!.left = animation!.until - natives.now()
            animation!.animator.pauseAnimation()
          } else if (!next && running()) {
            animation!.until = natives.now() + animation!.left
            animation!.left = 0
            animation!.animator.startAnimation()
          }
          paused = next
          return
        }
        case 'phase': {
          if (!isNewTarget(value, previous)) return
          if (running()) animation!.animator.stopAnimation(true)
          animation = undefined
          const to = plainScale(value.value)
          if (value.seconds <= 0) {
            view.setScale(to, to, 1)
            return
          }
          const animator = view.animate(value.seconds, AnimationCurve.EaseInOut, () => view.setScale(to, to, 1))
          animator.startAnimation()
          animation = { animator, until: natives.now() + value.seconds * 1000, left: 0 }
          if (paused) {
            animation.left = value.seconds * 1000
            animator.pauseAnimation()
          }
          return
        }
      }
    },
  }
}
