/**
 * Multiple object tracking (MOT), a classic test of attention: a few dots
 * are marked as targets, then all of them look alike and wander around a
 * box; afterwards you pick the ones you think were targets.
 *
 * This file is the game's rules and motion, with no screen and no clock.
 * Everything random comes from a seeded source, so a round can be played
 * again exactly, and tested. Motion runs in fixed steps of STEP_MS, so a
 * long frame moves the dots as far as the short frames it replaces.
 */

/** The box is square, ARENA points a side. */
export const ARENA = 320
export const RADIUS = 14
/** Free space between dots, and between a dot and a wall, where a round starts. */
export const GAP = 6
/** Motion is worked out in steps of this many ms. */
export const STEP_MS = 4
/** Fastest a dot turns, in radians per second. */
export const TURN = 1.2
/** How quickly a dot's turning changes, in radians per second per second. */
const JERK = 8

export const CUE_MS = 2000
export const TRACK_MS = 8000

export interface LevelConfig {
  readonly dots: number
  readonly targets: number
  /** Points per second. */
  readonly speed: number
}

const TOP_LEVEL = 20

/**
 * Level 1 is 8 dots, 3 targets, 70 points a second. Each level is faster;
 * every third adds a dot (up to 12), every sixth a target (up to 5).
 * Level 20 is as hard as it gets.
 */
export const levelOf = (level: number): LevelConfig => {
  const at = Math.min(TOP_LEVEL, Math.max(1, Math.floor(level))) - 1
  return { dots: Math.min(12, 8 + Math.floor(at / 3)), targets: Math.min(5, 3 + Math.floor(at / 6)), speed: 70 + 10 * at }
}

/** A staircase: all targets found goes up a level; anything less goes down one. */
export const nextLevel = (level: number, found: number, targets: number): number =>
  found === targets ? level + 1 : Math.max(1, level - 1)

/** How many picked dots were targets. */
export const score = (targets: ReadonlyArray<number>, picked: ReadonlyArray<number>): number =>
  picked.filter(index => targets.includes(index)).length

/** Mulberry32: a small, fast seeded source of numbers in [0, 1). */
export const random = (seed: number): (() => number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The targets of a round: K different dots, in order. Its own random stream, so motion does not change them. */
export const targetsFor = (seed: number, config: LevelConfig): Array<number> => {
  const next = random(seed ^ 0x5bd1e995)
  const indices = Array.from({ length: config.dots }, (_, index) => index)
  for (let i = 0; i < config.targets; i++) {
    const j = i + Math.floor(next() * (config.dots - i))
    ;[indices[i], indices[j]] = [indices[j]!, indices[i]!]
  }
  return indices.slice(0, config.targets).sort((a, b) => a - b)
}

export interface Dot {
  x: number
  y: number
  /** Radians; 0 is to the right, positive turns down the screen. */
  heading: number
  /** How fast the heading changes now, radians per second. */
  turn: number
}

export interface World {
  readonly size: number
  readonly speed: number
  /** Fastest turn; 0 for dots that go straight. */
  readonly turnLimit: number
  readonly dots: Array<Dot>
  readonly targets: ReadonlyArray<number>
  readonly random: () => number
  /** Time not yet stepped, in ms. */
  carry: number
}

export interface WorldOptions {
  readonly size: number
  readonly speed: number
  readonly seed: number
  /** Fastest turn. Default TURN; 0 makes dots go straight, for tests. */
  readonly turn?: number
  readonly dots: ReadonlyArray<{ readonly x: number; readonly y: number; readonly heading: number }>
  readonly targets?: ReadonlyArray<number>
}

export const worldOf = (options: WorldOptions): World => ({
  size: options.size,
  speed: options.speed,
  turnLimit: options.turn ?? TURN,
  dots: options.dots.map(dot => ({ ...dot, turn: 0 })),
  targets: options.targets ?? [],
  random: random(options.seed),
  carry: 0,
})

/** A round's start: dots placed apart, inside the box, each with its own heading. */
export const makeWorld = (seed: number, config: LevelConfig): World => {
  const next = random(seed)
  const low = RADIUS + GAP
  const high = ARENA - RADIUS - GAP
  const apart = 2 * RADIUS + GAP
  const dots: Array<{ x: number; y: number; heading: number }> = []
  for (let tries = 0; dots.length < config.dots; tries++) {
    if (tries > 10_000) throw new Error(`${config.dots} dots do not fit in the box`)
    const x = low + next() * (high - low)
    const y = low + next() * (high - low)
    if (dots.every(dot => Math.hypot(dot.x - x, dot.y - y) >= apart)) dots.push({ x, y, heading: next() * 2 * Math.PI - Math.PI })
  }
  return worldOf({ size: ARENA, speed: config.speed, seed: seed + 1, dots, targets: targetsFor(seed, config) })
}

const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle))

const keepInside = (world: World, dot: Dot): void => {
  const low = RADIUS
  const high = world.size - RADIUS
  if (dot.x < low) {
    dot.x = 2 * low - dot.x
    dot.heading = Math.PI - dot.heading
  } else if (dot.x > high) {
    dot.x = 2 * high - dot.x
    dot.heading = Math.PI - dot.heading
  }
  if (dot.y < low) {
    dot.y = 2 * low - dot.y
    dot.heading = -dot.heading
  } else if (dot.y > high) {
    dot.y = 2 * high - dot.y
    dot.heading = -dot.heading
  }
  dot.heading = wrap(dot.heading)
}

const clampInside = (world: World, dot: Dot): void => {
  dot.x = Math.min(world.size - RADIUS, Math.max(RADIUS, dot.x))
  dot.y = Math.min(world.size - RADIUS, Math.max(RADIUS, dot.y))
}

/**
 * Two dots that touch and are closing turn away, each mirroring its
 * heading off the line between them, so speeds stay the same. Then they
 * are pushed apart so they no longer overlap.
 */
const collide = (world: World, a: Dot, b: Dot): void => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const distance = Math.hypot(dx, dy)
  const touching = 2 * RADIUS
  if (distance >= touching || distance === 0) return
  const nx = dx / distance
  const ny = dy / distance
  const along = (dot: Dot) => Math.cos(dot.heading) * nx + Math.sin(dot.heading) * ny
  const mirror = (dot: Dot, toward: number) => {
    const vx = Math.cos(dot.heading) - 2 * toward * nx
    const vy = Math.sin(dot.heading) - 2 * toward * ny
    dot.heading = Math.atan2(vy, vx)
  }
  const aToward = along(a)
  const bToward = along(b)
  if (aToward > 0) mirror(a, aToward)
  if (bToward < 0) mirror(b, bToward)
  const push = (touching - distance) / 2
  a.x -= nx * push
  a.y -= ny * push
  b.x += nx * push
  b.y += ny * push
  clampInside(world, a)
  clampInside(world, b)
}

const stepOnce = (world: World, seconds: number): void => {
  const distance = world.speed * seconds
  for (const dot of world.dots) {
    if (world.turnLimit > 0) {
      dot.turn = Math.min(world.turnLimit, Math.max(-world.turnLimit, dot.turn + (world.random() * 2 - 1) * JERK * seconds))
      dot.heading = wrap(dot.heading + dot.turn * seconds)
    }
    dot.x += Math.cos(dot.heading) * distance
    dot.y += Math.sin(dot.heading) * distance
    keepInside(world, dot)
  }
  for (let i = 0; i < world.dots.length; i++) {
    for (let j = i + 1; j < world.dots.length; j++) collide(world, world.dots[i]!, world.dots[j]!)
  }
}

/** Moves the world on by `ms`, in fixed steps. What is left over waits for the next call. */
export const step = (world: World, ms: number): void => {
  world.carry += ms
  while (world.carry >= STEP_MS) {
    stepOnce(world, STEP_MS / 1000)
    world.carry -= STEP_MS
  }
}
