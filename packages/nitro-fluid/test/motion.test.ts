import { describe, expect, it } from 'vitest'

import {
  DecelerationRate,
  nearest,
  project,
  relativeVelocity,
  rubberBand,
  rubberBandClamp,
  springFrequency,
  springProgress,
} from '../src/motion'

describe('project: where a flick would land', () => {
  it('a flick at 1,000 points per second lands 499 points on, at the normal rate', () => {
    expect(project(0, 1000)).toBeCloseTo(499, 6)
  })

  it('starts from the value and goes the way the finger went', () => {
    expect(project(100, -500)).toBeCloseTo(-149.5, 6)
  })

  it('no velocity: it stays where it is', () => {
    expect(project(42, 0)).toBe(42)
  })

  it('the fast rate stops five times sooner', () => {
    expect(project(0, 1000, DecelerationRate.fast)).toBeCloseTo(99, 6)
  })
})

describe('nearest: the snap target for a projected value', () => {
  const heights = [0, 300, 600]

  it('picks the closest target on each side of a midpoint', () => {
    expect(nearest(heights, 449)).toBe(300)
    expect(nearest(heights, 451)).toBe(600)
  })

  it('a value past the ends picks the end', () => {
    expect(nearest(heights, -900)).toBe(0)
    expect(nearest(heights, 5000)).toBe(600)
  })

  it('a tie goes to the first target in the list', () => {
    expect(nearest(heights, 450)).toBe(300)
    expect(nearest([600, 300], 450)).toBe(600)
  })

  it('throws with no targets', () => {
    expect(() => nearest([], 1)).toThrow()
  })
})

describe('rubberBand: pulling past an edge', () => {
  it('pulling a full dimension past the edge moves about 35% of it', () => {
    // (1 - 1 / (100 * 0.55 / 100 + 1)) * 100
    expect(rubberBand(100, 100)).toBeCloseTo(35.4839, 3)
  })

  it('at first it follows at the constant (0.55), then gives less and less', () => {
    expect(rubberBand(1, 1000)).toBeCloseTo(0.55, 2)
    // Each further 50 points of pull moves it less than the 50 before.
    const at = [0, 50, 100, 150].map(x => rubberBand(x, 100))
    for (let i = 2; i < at.length; i++) {
      expect(at[i]! - at[i - 1]!).toBeGreaterThan(0)
      expect(at[i]! - at[i - 1]!).toBeLessThan(at[i - 1]! - at[i - 2]!)
    }
  })

  it('never reaches the dimension, however hard the pull', () => {
    expect(rubberBand(1e7, 100)).toBeLessThan(100)
    expect(rubberBand(1e7, 100)).toBeGreaterThan(99)
  })

  it('a pull the other way mirrors it, and no pull is no movement', () => {
    expect(rubberBand(-100, 100)).toBeCloseTo(-35.4839, 3)
    expect(rubberBand(0, 100)).toBe(0)
  })

  it('a dimension of zero gives no movement', () => {
    expect(rubberBand(50, 0)).toBe(0)
  })
})

describe('rubberBandClamp: a range with soft ends', () => {
  it('inside the range the value is unchanged', () => {
    expect(rubberBandClamp(50, 0, 100, 100)).toBe(50)
    expect(rubberBandClamp(0, 0, 100, 100)).toBe(0)
    expect(rubberBandClamp(100, 0, 100, 100)).toBe(100)
  })

  it('past the top the overshoot is banded from the top', () => {
    // 100 + (1 - 1 / (50 * 0.55 / 100 + 1)) * 100
    expect(rubberBandClamp(150, 0, 100, 100)).toBeCloseTo(121.5686, 3)
  })

  it('past the bottom the overshoot is banded from the bottom', () => {
    expect(rubberBandClamp(-100, 0, 100, 100)).toBeCloseTo(-35.4839, 3)
    expect(rubberBandClamp(-100, -20, 100, 100)).toBeCloseTo(-20 - 30.5556, 3)
  })
})

describe('relativeVelocity: the start velocity a spring takes', () => {
  it('1,000 points per second with 200 points to go is 5 distances per second', () => {
    expect(relativeVelocity([1000], [0], [200])).toBe(5)
  })

  it('moving away from the target is negative', () => {
    expect(relativeVelocity([-1000], [0], [200])).toBe(-5)
    expect(relativeVelocity([1000], [300], [100])).toBe(-5)
  })

  it('no distance to go gives 0, not infinity', () => {
    expect(relativeVelocity([500], [50], [50])).toBe(0)
  })

  it('in two channels only the part along the way to the target counts', () => {
    expect(relativeVelocity([300, 400], [0, 0], [100, 0])).toBe(3)
    expect(relativeVelocity([-100, -100], [100, 100], [0, 0])).toBe(1)
    expect(relativeVelocity([0, 900], [0, 0], [100, 0])).toBe(0)
  })
})

describe('springProgress: the spring the fake phone plays', () => {
  const derivative = (f: (t: number) => number, t: number, h = 1e-5) => (f(t + h) - f(t - h)) / (2 * h)
  const second = (f: (t: number) => number, t: number, h = 1e-4) => (f(t + h) - 2 * f(t) + f(t - h)) / (h * h)

  for (const damping of [0.5, 1, 1.6]) {
    describe(`damping ${damping}`, () => {
      const duration = 0.5
      const omega = springFrequency(duration, damping)

      it('starts at 0 with the velocity it was given', () => {
        const f = (t: number) => springProgress(t, duration, damping, 4)
        expect(springProgress(0, duration, damping, 4)).toBe(0)
        expect(derivative(f, 1e-4)).toBeCloseTo(4, 1)
      })

      it('is a damped spring: x" + 2ζω x\' + ω²(x - 1) = 0', () => {
        const f = (t: number) => springProgress(t, duration, damping, -3)
        for (const t of [0.05, 0.13, 0.3]) {
          const residual = second(f, t) + 2 * damping * omega * derivative(f, t) + omega * omega * (f(t) - 1)
          expect(Math.abs(residual)).toBeLessThan(0.05 * omega * omega)
        }
      })

      it('reaches the target and stays there', () => {
        // An overdamped spring creeps in, so it is given longer.
        const late = damping > 1 ? duration * 8 : duration * 3
        expect(springProgress(late, duration, damping)).toBeCloseTo(1, 2)
      })
    })
  }

  it('a light spring overshoots; a fully damped one does not', () => {
    const samples = (damping: number) => Array.from({ length: 100 }, (_, i) => springProgress(i * 0.01, 0.5, damping))
    expect(Math.max(...samples(0.5))).toBeGreaterThan(1.05)
    expect(Math.max(...samples(1))).toBeLessThanOrEqual(1)
  })

  it('a start velocity towards the target gets there sooner', () => {
    expect(springProgress(0.05, 0.5, 1, 10)).toBeGreaterThan(springProgress(0.05, 0.5, 1, 0) + 0.3)
  })
})
