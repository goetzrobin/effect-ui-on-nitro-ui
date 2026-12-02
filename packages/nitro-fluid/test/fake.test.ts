import { describe, expect, it } from 'vitest'

import { springProgress } from '../src/motion'
import { FakeFluid } from '../src/testing'
import { transform, velocity } from '../src/types'

const SPRING = { duration: 0.5, dampingRatio: 1 }

const start = () => {
  const fluid = new FakeFluid()
  const view = {}
  const ends: Array<boolean> = []
  return { fluid, view, ends, onEnd: (finished: boolean) => void ends.push(finished) }
}

describe('FakeFluid', () => {
  it('plays the damped spring and ends at the target after its duration', () => {
    const { fluid, view, ends, onEnd } = start()
    fluid.spring(view, transform({ x: 300 }), SPRING, velocity(), onEnd)
    expect(fluid.current(view).x).toBe(0)
    fluid.advance(100)
    expect(fluid.current(view).x).toBeCloseTo(300 * springProgress(0.1, 0.5, 1), 6)
    expect(ends).toEqual([])
    fluid.advance(400)
    expect(ends).toEqual([true])
    expect(fluid.current(view)).toEqual(transform({ x: 300 }))
    expect(fluid.running(view)).toBeUndefined()
  })

  it('stop mid-flight keeps the view where it was, and it stays there', () => {
    const { fluid, view, ends, onEnd } = start()
    fluid.spring(view, transform({ x: 300 }), SPRING, velocity(), onEnd)
    fluid.advance(100)
    const at = fluid.stop(view)!
    expect(at.x).toBeGreaterThan(10)
    expect(at.x).toBeLessThan(290)
    expect(ends).toEqual([false])
    fluid.advance(1000)
    expect(fluid.current(view).x).toBe(at.x)
    expect(ends).toEqual([false])
    expect(fluid.stop(view)).toBeUndefined()
  })

  it('the start velocity is kept per part, as a share of that part\'s distance', () => {
    const { fluid, view, onEnd } = start()
    fluid.set(view, transform({ x: 100, rotationY: 0 }))
    fluid.spring(view, transform({ x: 300, rotationY: 180 }), SPRING, velocity({ x: 1000, rotationY: -360 }), onEnd)
    const made = fluid.springs[0]!
    expect(made.from.x).toBe(100)
    expect(made.relative.x).toBe(5)
    expect(made.relative.rotationY).toBe(-2)
    expect(made.relative.y).toBe(0)
  })

  it('a flick towards the target gets the view further along than no flick', () => {
    const still = start()
    const flicked = start()
    still.fluid.spring(still.view, transform({ y: 400 }), SPRING, velocity(), still.onEnd)
    flicked.fluid.spring(flicked.view, transform({ y: 400 }), SPRING, velocity({ y: 2000 }), flicked.onEnd)
    still.fluid.advance(50)
    flicked.fluid.advance(50)
    expect(flicked.fluid.current(flicked.view).y).toBeGreaterThan(still.fluid.current(still.view).y + 50)
  })

  it('a new spring stops the running one and starts from where it was', () => {
    const { fluid, view, ends, onEnd } = start()
    fluid.spring(view, transform({ x: 300 }), SPRING, velocity(), onEnd)
    fluid.advance(100)
    const mid = fluid.current(view).x
    fluid.spring(view, transform({ x: 0 }), SPRING, velocity(), onEnd)
    expect(ends).toEqual([false])
    expect(fluid.springs[1]!.from.x).toBe(mid)
    expect(fluid.springs[0]!.state).toBe('stopped')
  })

  it('a spring with nothing to move ends on the next tick, not inside the call', () => {
    const { fluid, view, ends, onEnd } = start()
    fluid.spring(view, transform(), SPRING, velocity(), onEnd)
    expect(ends).toEqual([])
    fluid.advance(0)
    expect(ends).toEqual([true])
  })

  it('set during a spring stops it and puts the view there', () => {
    const { fluid, view, ends, onEnd } = start()
    fluid.spring(view, transform({ x: 300 }), SPRING, velocity(), onEnd)
    fluid.advance(100)
    fluid.set(view, transform({ x: 42 }))
    expect(ends).toEqual([false])
    fluid.advance(1000)
    expect(fluid.current(view).x).toBe(42)
  })
})

describe('FakeFluid shapes', () => {
  const square = { points: [0, 0, 10, 0, 10, 10, 0, 10], fill: 0x112233ff, stroke: 0, lineWidth: 0 }
  const diamond = { points: [5, 0, 10, 5, 5, 10, 0, 5], fill: 0x112233ff, stroke: 0, lineWidth: 0 }

  it('the first shape is put there at once; the next turns from it as a spring', () => {
    const fluid = new FakeFluid()
    const view = {}
    fluid.shape(view, square, SPRING)
    expect(fluid.shapeOf(view)).toEqual(square)
    expect(fluid.shapes).toEqual([{ view, from: undefined, to: square, spring: SPRING }])
    fluid.shape(view, diamond, SPRING)
    expect(fluid.shapes.at(-1)).toEqual({ view, from: square, to: diamond, spring: SPRING })
    expect(fluid.shapeOf(view)).toEqual(diamond)
  })

  it('keeps each view apart, and refuses outlines with a different number of points', () => {
    const fluid = new FakeFluid()
    const one = {}
    const two = {}
    fluid.shape(one, square, SPRING)
    fluid.shape(two, diamond, SPRING)
    expect(fluid.shapeOf(one)).toEqual(square)
    expect(() => fluid.shape(one, { ...square, points: [0, 0, 1, 1] }, SPRING)).toThrow(/same number of points/)
  })
})
