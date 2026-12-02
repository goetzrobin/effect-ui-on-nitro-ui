/**
 * The Mood map's maths: the hex grid, the bubble nearest the middle, where
 * a sand-table flick comes to rest, the lens, the colours and the outlines.
 */
import { project } from 'nitro-fluid/motion'
import { describe, expect, it } from 'vitest'

import {
  BUBBLE,
  COLS,
  FEELING_LIST,
  glideTarget,
  hexCentre,
  hexLayout,
  LAYOUT,
  LENS,
  MARGIN,
  moodColor,
  nearestTo,
  offsetBounds,
  offsetFor,
  OUTLINE_POINTS,
  outlineOf,
  PITCH,
  ROW_PITCH,
  ROWS,
  SAND_RATE,
  SCALE_MAX,
  SCALE_MIN,
  scaleAt,
} from '../playground/moodMap.ts'

const centre = { x: 195, y: 300 }
const rgb = (hex: string) => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]

describe('the hex grid', () => {
  it('has about sixty feelings, each word once', () => {
    expect(FEELING_LIST.length).toBe(COLS * ROWS)
    expect(FEELING_LIST.length).toBeGreaterThanOrEqual(56)
    expect(new Set(FEELING_LIST.map(each => each.word)).size).toBe(FEELING_LIST.length)
  })

  it('puts rows a hex step apart and shifts every other row by half a pitch', () => {
    expect(hexCentre(0, 0)).toEqual({ x: MARGIN, y: MARGIN })
    expect(hexCentre(1, 0).x - hexCentre(0, 0).x).toBe(PITCH)
    expect(hexCentre(0, 1).x - hexCentre(0, 0).x).toBe(PITCH / 2)
    expect(hexCentre(0, 2).x).toBe(MARGIN)
    expect(hexCentre(0, 1).y - hexCentre(0, 0).y).toBeCloseTo(PITCH * 0.866, 2)
  })

  it('every bubble is a pitch from each of its six neighbours, so none overlap at scale 1', () => {
    const layout = hexLayout(4, 4)
    const at = hexCentre(1, 1)
    const near = layout.filter(each => Math.abs(Math.hypot(each.x - at.x, each.y - at.y) - PITCH) < 1e-6)
    expect(near).toHaveLength(6)
    expect(BUBBLE).toBeLessThan(PITCH)
    expect(ROW_PITCH).toBeLessThan(PITCH)
  })
})

describe('the bubble nearest the middle', () => {
  it('is the one whose offset was asked for', () => {
    for (const index of [0, 9, 27, 63]) expect(nearestTo(offsetFor(index, centre), centre)).toBe(index)
  })

  it('changes when the plane moves past half way to a neighbour', () => {
    const at = offsetFor(27, centre)
    expect(nearestTo({ x: at.x - PITCH * 0.45, y: at.y }, centre)).toBe(27)
    expect(nearestTo({ x: at.x - PITCH * 0.55, y: at.y }, centre)).toBe(28)
  })
})

describe('the sand-table glide', () => {
  it('projects with much more friction than a scroll view', () => {
    expect(SAND_RATE).toBeLessThan(0.99)
    const slide = project(0, 1000, SAND_RATE)
    expect(slide).toBeGreaterThan(40)
    expect(slide).toBeLessThan(100)
  })

  it('a still release settles on the nearest bubble', () => {
    const at = offsetFor(27, centre)
    const target = glideTarget({ x: at.x - 30, y: at.y + 20 }, { x: 0, y: 0 }, centre)
    expect(target.index).toBe(27)
    expect(target.offset).toEqual(at)
  })

  it('a flick carries a short way: one bubble on for a firm flick, not across the field', () => {
    const at = offsetFor(27, centre)
    // Moving the plane left brings the bubble on the right to the middle.
    expect(glideTarget(at, { x: -1000, y: 0 }, centre).index).toBe(28)
    expect(glideTarget(at, { x: -300, y: 0 }, centre).index).toBe(27)
    const far = glideTarget(at, { x: -3000, y: 0 }, centre)
    expect(far.index).toBeGreaterThan(28)
    expect(far.index).toBeLessThanOrEqual(31)
  })

  it('a flick past the edge stops on the last bubble', () => {
    const at = offsetFor(31, centre)
    expect(glideTarget(at, { x: -5000, y: 0 }, centre).index).toBe(31)
  })

  it('the bounds run from the last bubble in the middle to the first', () => {
    const bounds = offsetBounds(centre)
    expect(bounds.maxX).toBe(offsetFor(0, centre).x)
    expect(bounds.minY).toBe(offsetFor(LAYOUT.length - 1, centre).y)
  })
})

describe('the lens', () => {
  it('is largest in the middle and falls off smoothly to the smallest', () => {
    expect(scaleAt(0)).toBeCloseTo(SCALE_MAX, 6)
    expect(scaleAt(LENS * 4)).toBeCloseTo(SCALE_MIN, 3)
    let last = scaleAt(0)
    for (let d = 10; d < 600; d += 10) {
      const now = scaleAt(d)
      expect(now).toBeLessThan(last)
      // No step bigger than a few hundredths between 10-point steps: a smooth falloff.
      expect(last - now).toBeLessThan(0.05)
      last = now
    }
  })

  it('neighbours of the middle bubble do not overlap it', () => {
    expect((BUBBLE * scaleAt(0)) / 2 + (BUBBLE * scaleAt(PITCH)) / 2).toBeLessThan(PITCH)
  })
})

describe('the mood colours', () => {
  it('unpleasant and lively is warm red, pleasant and lively is yellow, calm and pleasant is green, low and unpleasant is blue', () => {
    const [r1, g1, b1] = rgb(moodColor(-1, 1))
    expect(r1).toBeGreaterThan(g1 + 60)
    expect(r1).toBeGreaterThan(b1 + 60)
    const [r2, g2, b2] = rgb(moodColor(1, 1))
    expect(r2).toBeGreaterThan(b2 + 80)
    expect(g2).toBeGreaterThan(b2 + 60)
    const [r3, g3] = rgb(moodColor(1, -1))
    expect(g3).toBeGreaterThan(r3 + 40)
    const [r4, , b4] = rgb(moodColor(-1, -1))
    expect(b4).toBeGreaterThan(r4 + 40)
  })

  it('blends smoothly, with no jump between close moods', () => {
    for (let v = -1; v <= 1; v += 0.05) {
      for (let e = -1; e <= 1; e += 0.05) {
        const a = rgb(moodColor(v, e))
        const b = rgb(moodColor(v + 0.05, e))
        const c = rgb(moodColor(v, e + 0.05))
        for (let i = 0; i < 3; i++) {
          expect(Math.abs(a[i]! - b[i]!)).toBeLessThan(12)
          expect(Math.abs(a[i]! - c[i]!)).toBeLessThan(12)
        }
      }
    }
  })

  it('never turns purple: wherever blue leads red, green is not far behind', () => {
    for (let v = -1; v <= 1; v += 0.1) {
      for (let e = -1; e <= 1; e += 0.1) {
        const [r, g, b] = rgb(moodColor(v, e))
        const purple = r > g + 20 && b > g + 20
        expect(purple).toBe(false)
      }
    }
  })
})

describe('the outlines', () => {
  const kinds = ['circle', 'squircle', 'notch', 'wave', 'bite', 'lobes', 'arch', 'tilt'] as const

  it('every kind has the same number of points, so any two can blend', () => {
    for (const kind of kinds) expect(outlineOf(kind, BUBBLE)).toHaveLength(OUTLINE_POINTS * 2)
  })

  it('every kind fits the same circle and reaches it', () => {
    for (const kind of kinds) {
      const points = outlineOf(kind, 100)
      let most = 0
      for (let i = 0; i < points.length; i += 2) most = Math.max(most, Math.hypot(points[i]! - 50, points[i + 1]! - 50))
      expect(most).toBeLessThanOrEqual(50.01)
      expect(most).toBeGreaterThan(49.5)
    }
  })

  it('the circle is round, and the others are not', () => {
    const distances = (kind: (typeof kinds)[number]) => {
      const points = outlineOf(kind, 100)
      const out: Array<number> = []
      for (let i = 0; i < points.length; i += 2) out.push(Math.hypot(points[i]! - 50, points[i + 1]! - 50))
      return out
    }
    for (const d of distances('circle')) expect(d).toBeCloseTo(50, 1)
    for (const kind of kinds.filter(each => each !== 'circle')) expect(Math.min(...distances(kind))).toBeLessThan(47)
  })

  it('the notch is cut in at the top', () => {
    const points = outlineOf('notch', 100)
    // The first point is straight up.
    expect(points[0]).toBeCloseTo(50, 1)
    expect(points[1]).toBeGreaterThan(15)
  })
})
