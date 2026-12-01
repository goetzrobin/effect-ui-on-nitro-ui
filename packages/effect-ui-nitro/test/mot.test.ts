/**
 * Multiple object tracking: the rules and the motion, as plain functions.
 * Everything random comes from a seed, so each check is repeatable.
 */
import { describe, expect, it } from 'vitest'

import {
  ARENA,
  GAP,
  levelOf,
  makeWorld,
  nextLevel,
  random,
  RADIUS,
  score,
  step,
  targetsFor,
  type World,
  worldOf,
} from '../playground/mot.ts'

const closest = (world: World): number => {
  let best = Infinity
  for (let i = 0; i < world.dots.length; i++) {
    for (let j = i + 1; j < world.dots.length; j++) {
      const a = world.dots[i]!
      const b = world.dots[j]!
      best = Math.min(best, Math.hypot(a.x - b.x, a.y - b.y))
    }
  }
  return best
}

const inBounds = (world: World): boolean =>
  world.dots.every(
    dot => dot.x >= RADIUS - 1e-9 && dot.x <= world.size - RADIUS + 1e-9 && dot.y >= RADIUS - 1e-9 && dot.y <= world.size - RADIUS + 1e-9,
  )

/** Runs the world as 60 Hz frames for `ms`, checking after every frame. */
const play = (world: World, ms: number, check: (world: World) => void) => {
  for (let at = 0; at < ms; at += 1000 / 60) {
    step(world, 1000 / 60)
    check(world)
  }
}

describe('the random source', () => {
  it('the same seed gives the same numbers, another seed others, all in [0, 1)', () => {
    const a = random(42)
    const b = random(42)
    const c = random(43)
    const as = Array.from({ length: 50 }, a)
    expect(Array.from({ length: 50 }, b)).toEqual(as)
    expect(Array.from({ length: 50 }, c)).not.toEqual(as)
    expect(as.every(n => n >= 0 && n < 1)).toBe(true)
    expect(new Set(as.map(n => Math.floor(n * 10))).size).toBeGreaterThan(6)
  })
})

describe('levels and scoring', () => {
  it('level 1 is 8 dots, 3 targets; harder levels add speed, then dots, then targets, up to a limit', () => {
    expect(levelOf(1)).toMatchObject({ dots: 8, targets: 3 })
    for (let level = 1; level < 30; level++) {
      const now = levelOf(level)
      const next = levelOf(level + 1)
      expect(next.speed).toBeGreaterThanOrEqual(now.speed)
      expect(next.dots).toBeGreaterThanOrEqual(now.dots)
      expect(next.targets).toBeGreaterThanOrEqual(now.targets)
      expect(next.speed > now.speed || next.dots > now.dots || next.targets > now.targets || level >= 20).toBe(true)
      expect(next.targets).toBeLessThan(next.dots)
    }
    expect(levelOf(100)).toEqual(levelOf(200))
    expect(levelOf(100).dots).toBeLessThanOrEqual(12)
  })

  it('all targets found: one level up; any miss: one level down, never below 1', () => {
    expect(nextLevel(1, 3, 3)).toBe(2)
    expect(nextLevel(4, 2, 3)).toBe(3)
    expect(nextLevel(1, 0, 3)).toBe(1)
  })

  it('score counts picked dots that were targets', () => {
    expect(score([1, 4, 6], [6, 1, 4])).toBe(3)
    expect(score([1, 4, 6], [0, 1, 2])).toBe(1)
    expect(score([1, 4, 6], [])).toBe(0)
  })

  it('targets are K different dots, from the seed', () => {
    const config = levelOf(5)
    const targets = targetsFor(7, config)
    expect(targets).toHaveLength(config.targets)
    expect(new Set(targets).size).toBe(config.targets)
    expect(targets.every(index => Number.isInteger(index) && index >= 0 && index < config.dots)).toBe(true)
    expect(targetsFor(7, config)).toEqual(targets)
    expect(makeWorld(7, config).targets).toEqual(targets)
    const others = Array.from({ length: 10 }, (_, seed) => targetsFor(seed, config).join())
    expect(new Set(others).size).toBeGreaterThan(3)
  })
})

describe('motion', () => {
  it('dots start inside the box, apart from each other', () => {
    for (let seed = 0; seed < 20; seed++) {
      const world = makeWorld(seed, levelOf(30))
      expect(world.dots).toHaveLength(levelOf(30).dots)
      expect(inBounds(world)).toBe(true)
      expect(closest(world)).toBeGreaterThanOrEqual(2 * RADIUS + GAP)
    }
  })

  it('the same seed moves the same way', () => {
    const a = makeWorld(3, levelOf(2))
    const b = makeWorld(3, levelOf(2))
    play(a, 2000, () => {})
    play(b, 2000, () => {})
    expect(a.dots).toEqual(b.dots)
    const c = makeWorld(4, levelOf(2))
    play(c, 2000, () => {})
    expect(c.dots).not.toEqual(a.dots)
  })

  it('every dot moves at the level speed, and its heading drifts, but only so fast', () => {
    const world = makeWorld(11, levelOf(1))
    const before = world.dots.map(dot => ({ ...dot }))
    step(world, 20)
    world.dots.forEach((dot, index) => {
      const moved = Math.hypot(dot.x - before[index]!.x, dot.y - before[index]!.y)
      expect(moved).toBeCloseTo(levelOf(1).speed * 0.02, 1)
    })
    // One dot alone in a huge box: over a second its heading changes, by less than a right angle.
    const alone = worldOf({ size: 10_000, speed: 50, seed: 2, dots: [{ x: 5000, y: 5000, heading: 0 }] })
    play(alone, 1000, () => {})
    const turned = Math.abs(alone.dots[0]!.heading)
    expect(turned).toBeGreaterThan(0.01)
    expect(turned).toBeLessThan(Math.PI / 2)
  })

  it('bounces off a wall: a dot heading at the right wall comes back, inside the box', () => {
    const world = worldOf({ size: ARENA, speed: 200, seed: 1, turn: 0, dots: [{ x: ARENA - RADIUS - 2, y: 100, heading: 0 }] })
    step(world, 100)
    const dot = world.dots[0]!
    expect(dot.x).toBeLessThanOrEqual(ARENA - RADIUS)
    expect(Math.cos(dot.heading)).toBeLessThan(0)
    // 20 points in 100 ms: 2 to the wall, 18 back.
    expect(dot.x).toBeCloseTo(ARENA - RADIUS - 18, 5)
    expect(dot.y).toBeCloseTo(100, 5)
  })

  it('bounces off the top and a corner too', () => {
    const top = worldOf({ size: ARENA, speed: 100, seed: 1, turn: 0, dots: [{ x: 100, y: RADIUS + 1, heading: -Math.PI / 2 }] })
    step(top, 100)
    expect(top.dots[0]!.y).toBeCloseTo(RADIUS + 9, 5)
    expect(Math.sin(top.dots[0]!.heading)).toBeGreaterThan(0)
    const corner = worldOf({ size: ARENA, speed: 100, seed: 1, turn: 0, dots: [{ x: RADIUS + 1, y: RADIUS + 1, heading: (-3 * Math.PI) / 4 }] })
    step(corner, 100)
    expect(Math.cos(corner.dots[0]!.heading)).toBeGreaterThan(0)
    expect(Math.sin(corner.dots[0]!.heading)).toBeGreaterThan(0)
    expect(inBounds(corner)).toBe(true)
  })

  it('two dots heading at each other bounce apart and do not pass through', () => {
    const world = worldOf({
      size: ARENA,
      speed: 120,
      seed: 1,
      turn: 0,
      dots: [
        { x: 100, y: 160, heading: 0 },
        { x: 220, y: 160, heading: Math.PI },
      ],
    })
    play(world, 1000, w => {
      expect(closest(w)).toBeGreaterThanOrEqual(2 * RADIUS - 0.5)
      expect(w.dots[0]!.x).toBeLessThan(w.dots[1]!.x)
    })
    expect(Math.cos(world.dots[0]!.heading)).toBeLessThan(0)
    expect(Math.cos(world.dots[1]!.heading)).toBeGreaterThan(0)
  })

  it('a crowded, fast level for 8 s: every dot stays in the box and no two overlap', () => {
    for (const seed of [1, 2, 3]) {
      const world = makeWorld(seed, levelOf(40))
      play(world, 8000, w => {
        expect(inBounds(w)).toBe(true)
        expect(closest(w)).toBeGreaterThanOrEqual(2 * RADIUS - 0.5)
      })
    }
  })

  it('a long frame moves as far as the short ones it replaces', () => {
    const a = worldOf({ size: 10_000, speed: 100, seed: 5, turn: 0, dots: [{ x: 5000, y: 5000, heading: 0.3 }] })
    const b = worldOf({ size: 10_000, speed: 100, seed: 5, turn: 0, dots: [{ x: 5000, y: 5000, heading: 0.3 }] })
    step(a, 500)
    play(b, 500, () => {})
    expect(a.dots[0]!.x).toBeCloseTo(b.dots[0]!.x, 0)
    expect(a.dots[0]!.y).toBeCloseTo(b.dots[0]!.y, 0)
  })
})
