/**
 * What the host does with a `morph` element's outline.
 *
 * With nitro-fluid in the app, a changed outline is one `fluid.shape` call:
 * the phone springs the old outline into the new one, with no JavaScript
 * per frame. Without it, a round view of the fill colour stands in, as big
 * as the outline.
 */
import type { FluidApi, FluidSpring } from 'nitro-fluid/types'

import { type ColorValue, processColor } from '../color.ts'
import type * as Nitro from '../Nitro.ts'
import type { NView } from '../nitro/types.ts'

export const MORPH_KEYS: ReadonlyArray<string> = ['outline', 'morphSpring']

/** How a morph turns when no spring is given. */
export const MORPH_SPRING: Nitro.Spring = { duration: 0.55, damping: 0.78 }

const colorOf = (value: ColorValue | undefined): number => (value === undefined ? 0 : processColor(value))

const sameOutline = (a: Nitro.MorphOutline | undefined, b: Nitro.MorphOutline | undefined): boolean => {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  if (a.fill !== b.fill || a.stroke !== b.stroke || (a.lineWidth ?? 0) !== (b.lineWidth ?? 0)) return false
  if (a.points.length !== b.points.length) return false
  for (let i = 0; i < a.points.length; i++) if (a.points[i] !== b.points[i]) return false
  return true
}

/** The outline's width and height. */
const extent = (points: ReadonlyArray<number>): { readonly width: number; readonly height: number } => {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i + 1 < points.length; i += 2) {
    minX = Math.min(minX, points[i]!)
    maxX = Math.max(maxX, points[i]!)
    minY = Math.min(minY, points[i + 1]!)
    maxY = Math.max(maxY, points[i + 1]!)
  }
  return points.length < 2 ? { width: 0, height: 0 } : { width: maxX - minX, height: maxY - minY }
}

export const setMorph = (
  view: NView,
  fluid: FluidApi<NView> | undefined,
  outline: Nitro.MorphOutline | undefined,
  previous: Nitro.MorphOutline | undefined,
  spring: Nitro.Spring | undefined,
): void => {
  if (outline === undefined || sameOutline(outline, previous)) return
  if (fluid === undefined) {
    const { width, height } = extent(outline.points)
    view.setBackgroundColor(outline.fill === undefined ? undefined : processColor(outline.fill))
    view.cornerRadius = Math.min(width, height) / 2
    return
  }
  const { duration, damping } = spring ?? MORPH_SPRING
  const fluidSpring: FluidSpring = { duration, dampingRatio: damping }
  fluid.shape(
    view,
    { points: [...outline.points], fill: colorOf(outline.fill), stroke: colorOf(outline.stroke), lineWidth: outline.lineWidth ?? 0 },
    fluidSpring,
  )
}
