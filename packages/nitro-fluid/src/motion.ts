/**
 * Motion math for fluid interfaces, after Apple's WWDC 2018 talk
 * "Designing Fluid Interfaces". Plain functions with no state, so they run
 * the same in a test, in the host on every drag step, and in an update.
 *
 * Units: positions in points, velocities in points per second (what a pan
 * recogniser reports), times in seconds unless a name says otherwise.
 */

/** `UIScrollView.DecelerationRate`: how much speed is left after each millisecond. */
export const DecelerationRate = {
  normal: 0.998,
  fast: 0.99,
} as const

/**
 * Where a flick would come to rest if it slowed down the way a scroll view
 * does. Apple's formula, with the velocity turned from points per second
 * into points per millisecond:
 *
 *   value + velocity * rate / (1 - rate)
 *
 * At the normal rate a flick at 1,000 points per second lands about 500
 * points further on.
 */
export const project = (value: number, velocity: number, rate: number = DecelerationRate.normal): number =>
  value + ((velocity / 1000) * rate) / (1 - rate)

/** The target closest to `value`. On a tie, the first one in the list. Throws on an empty list. */
export const nearest = (targets: ReadonlyArray<number>, value: number): number => {
  if (targets.length === 0) throw new Error('nearest: no targets')
  let best = targets[0]!
  for (const target of targets) if (Math.abs(target - value) < Math.abs(best - value)) best = target
  return best
}

/** Apple's rubber-band constant: how stiff the band is. UIScrollView uses 0.55. */
export const RUBBER_BAND = 0.55

/**
 * How far a view moves when pulled `offset` points past an edge. The pull
 * gets harder the further it goes and never reaches `dimension`:
 *
 *   (1 - 1 / (offset * c / dimension + 1)) * dimension
 *
 * Negative offsets mirror positive ones.
 */
export const rubberBand = (offset: number, dimension: number, constant: number = RUBBER_BAND): number => {
  if (dimension <= 0) return 0
  const size = Math.abs(offset)
  const moved = (1 - 1 / ((size * constant) / dimension + 1)) * dimension
  return offset < 0 ? -moved : moved
}

/**
 * `value` held between `min` and `max`, with a rubber band past either end
 * instead of a hard stop. Inside the range it is `value` itself.
 */
export const rubberBandClamp = (
  value: number,
  min: number,
  max: number,
  dimension: number,
  constant: number = RUBBER_BAND,
): number => {
  if (value < min) return min + rubberBand(value - min, dimension, constant)
  if (value > max) return max + rubberBand(value - max, dimension, constant)
  return value
}

/**
 * The velocity a spring starts with, as UIKit's spring timing takes it:
 * "how much of the remaining distance per second". A view 200 points from
 * its target, let go at 1,000 points per second towards it, starts at 5.
 * Moving away from the target gives a negative number. No distance left
 * gives 0.
 *
 * With several channels (x and y, or a turn and a move) the velocity is
 * projected onto the line from `from` to `to`, so it is one number:
 * (v · d) / (d · d).
 */
export const relativeVelocity = (
  velocity: ReadonlyArray<number>,
  from: ReadonlyArray<number>,
  to: ReadonlyArray<number>,
): number => {
  let dot = 0
  let length = 0
  for (let i = 0; i < to.length; i++) {
    const d = to[i]! - (from[i] ?? 0)
    dot += (velocity[i] ?? 0) * d
    length += d * d
  }
  return length < 1e-12 ? 0 : dot / length
}

/**
 * How stiff a spring is, as an angular frequency (radians per second), for
 * a spring given as a duration and a damping ratio. Nitro UI's Android
 * animator uses the same rule (`HybridAnimator.kt`): the spring settles
 * within about `duration` seconds.
 */
export const springFrequency = (duration: number, dampingRatio: number): number =>
  4.6 / (Math.max(dampingRatio, 0.05) * Math.max(duration, 1e-3))

/**
 * How far along a spring is after `t` seconds: 0 at the start, 1 at the
 * target, above 1 while it overshoots. `velocity` is the start velocity in
 * the same units as `relativeVelocity` (target distances per second).
 *
 * The exact solution of a damped spring, for each kind of damping.
 */
export const springProgress = (t: number, duration: number, dampingRatio: number, velocity = 0): number => {
  if (t <= 0) return 0
  const omega = springFrequency(duration, dampingRatio)
  const zeta = Math.max(dampingRatio, 0)
  // e(t) = progress - 1, with e(0) = -1 and e'(0) = velocity.
  let e: number
  if (Math.abs(zeta - 1) < 1e-6) {
    e = Math.exp(-omega * t) * (-1 + (velocity - omega) * t)
  } else if (zeta < 1) {
    const damped = omega * Math.sqrt(1 - zeta * zeta)
    const b = (velocity - zeta * omega) / damped
    e = Math.exp(-zeta * omega * t) * (-Math.cos(damped * t) + b * Math.sin(damped * t))
  } else {
    const root = Math.sqrt(zeta * zeta - 1)
    const r1 = -omega * (zeta - root)
    const r2 = -omega * (zeta + root)
    const c1 = (velocity + r2) / (r1 - r2)
    const c2 = -1 - c1
    e = c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t)
  }
  return 1 + e
}
