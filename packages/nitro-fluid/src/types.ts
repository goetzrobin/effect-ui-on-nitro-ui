/**
 * The shapes the Fluid module takes and gives. Plain types, so the host,
 * the fake and the Effect service can use them without loading nitro-core.
 */

/**
 * Where a view is drawn, relative to where layout put it. Each part is
 * applied about the view's centre: scale, then the turn about the vertical
 * axis (seen with perspective), then the turn in the plane, then the move.
 */
export interface FluidTransform {
  /** Points. */
  x: number
  /** Points. */
  y: number
  /** 1 is the size layout gave it. */
  scale: number
  /** Degrees about the vertical axis, with perspective: a card flip. Not wrapped, so 360 is one full turn. */
  rotationY: number
  /** Degrees in the plane of the screen, clockwise. */
  rotationZ: number
}

/** A spring, as `Nitro.Spring` gives it: it settles in about `duration` seconds. */
export interface FluidSpring {
  /** Seconds. */
  duration: number
  /** 1 settles with no bounce; nearer 0 bounces more. */
  dampingRatio: number
}

/**
 * A closed outline drawn under a view's content, for `shape`. Every
 * outline a view is given should have the same number of points, so one can
 * turn into the next point by point.
 */
export interface FluidShape {
  /** x, y, x, y, ... in points, in the view's own coordinates (0, 0 is its top left). */
  points: Array<number>
  /** 0xRRGGBBAA. 0 draws no fill. */
  fill: number
  /** 0xRRGGBBAA. 0 draws no line. */
  stroke: number
  /** Points. 0 draws no line. */
  lineWidth: number
}

/**
 * The module as JavaScript sees it, for any view type `V`: the real one
 * takes Nitro UI views, the fake takes the fake phone's views.
 */
export interface FluidApi<V = object> {
  /** Points from the eye to the screen, for `rotationY`. Smaller is a stronger 3D effect. Default 800. */
  perspective: number
  /** Puts the view there at once. A spring running on it stops first, with `onEnd(false)`. */
  set(view: V, transform: FluidTransform): void
  /**
   * Springs the view from where it is on screen to `to`, starting at
   * `velocity` (each part per second, in its own unit). The spring runs on
   * the phone's side, not in JavaScript. A spring already running on the
   * view stops first, with `onEnd(false)`. `onEnd(true)` comes when it
   * settles, never inside this call. `onEnd` should not call Fluid again
   * straight away: send a message and act on it later.
   */
  spring(view: V, to: FluidTransform, spring: FluidSpring, velocity: FluidTransform, onEnd: (finished: boolean) => void): void
  /**
   * Stops the spring on the view, if one runs. The view stays where it is
   * on screen at that moment, and that is returned. Undefined when nothing ran.
   */
  stop(view: V): FluidTransform | undefined
  /** Where the view is on screen now, mid-spring or at rest. */
  current(view: V): FluidTransform
  /**
   * Draws `shape` under the view's content (a CAShapeLayer on iOS). The
   * first call puts it there at once; each later call turns the outline
   * there from wherever it is on screen, as a spring the phone runs. A
   * `spring` with a duration of 0 jumps. The points of two outlines are
   * paired in order, so give them the same count.
   */
  shape(view: V, shape: FluidShape, spring: FluidSpring): void
}

export const IDENTITY: FluidTransform = { x: 0, y: 0, scale: 1, rotationY: 0, rotationZ: 0 }
export const STILL: FluidTransform = { x: 0, y: 0, scale: 0, rotationY: 0, rotationZ: 0 }

/** A whole transform from some of its parts: the rest at rest. */
export const transform = (parts: Partial<FluidTransform> = {}): FluidTransform => ({ ...IDENTITY, ...parts })

/** A velocity from some of its parts: the rest still. */
export const velocity = (parts: Partial<FluidTransform> = {}): FluidTransform => ({ ...STILL, ...parts })

export const CHANNELS = ['x', 'y', 'scale', 'rotationY', 'rotationZ'] as const satisfies ReadonlyArray<keyof FluidTransform>
