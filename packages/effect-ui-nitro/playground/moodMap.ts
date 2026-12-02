/**
 * The Mood map's maths, with no screen and no clock: where each bubble sits,
 * which one is nearest the middle, where a flick comes to rest, how big a
 * bubble is at a distance from the middle, the colour of a mood, and the
 * outline each feeling turns into.
 *
 * The feel is a sand table: the field follows the finger one to one; let go
 * and it slides a short way, as if pushed through sand, then a bubble
 * settles in the middle.
 */
import { project } from 'nitro-fluid/motion'

// THE FEELINGS

/** An outline a feeling turns into when it is in the middle. */
export type ShapeKind = 'squircle' | 'notch' | 'wave' | 'bite' | 'lobes' | 'arch' | 'tilt'

export interface Feeling {
  readonly word: string
  /** One line: what the feeling is like. */
  readonly about: string
  readonly shape: ShapeKind
}

const f = (word: string, shape: ShapeKind, about: string): Feeling => ({ word, shape, about })

/**
 * Eight rows of eight. The top row has the most energy, the bottom the
 * least; in each row the leftmost is the least pleasant, the rightmost the
 * most. So a bubble's place in the grid is its place in the mood model.
 */
export const FEELINGS: ReadonlyArray<ReadonlyArray<Feeling>> = [
  [
    f('Furious', 'wave', 'Anger at full volume; hard to think past it.'),
    f('Panicked', 'notch', 'Everything feels urgent at once.'),
    f('Stressed', 'wave', 'More asked of you than you have right now.'),
    f('Jittery', 'wave', 'Restless energy with nowhere to go.'),
    f('Surprised', 'tilt', 'Caught off guard, for better or worse.'),
    f('Excited', 'lobes', 'Looking forward to something, and it shows.'),
    f('Thrilled', 'lobes', 'A rush of good news or a big win.'),
    f('Elated', 'lobes', 'Light, lifted, close to laughing.'),
  ],
  [
    f('Angry', 'notch', 'Something crossed a line that matters to you.'),
    f('Frightened', 'bite', 'Bracing for something that might go wrong.'),
    f('Nervous', 'wave', 'Butterflies before something that counts.'),
    f('Restless', 'tilt', 'Hard to sit still or settle on one thing.'),
    f('Energized', 'lobes', 'Ready to go, body and mind.'),
    f('Motivated', 'arch', 'You know what you want and want to start.'),
    f('Inspired', 'lobes', 'An idea has caught you and will not let go.'),
    f('Joyful', 'lobes', 'Glad all the way through.'),
  ],
  [
    f('Frustrated', 'notch', 'Trying hard and getting nowhere.'),
    f('Anxious', 'wave', 'Worry that hums along under everything.'),
    f('Worried', 'bite', 'One thing keeps coming back to mind.'),
    f('Tense', 'squircle', 'Tight shoulders, short breath, on guard.'),
    f('Alert', 'tilt', 'Awake and paying attention.'),
    f('Focused', 'squircle', 'One thing at a time, and it is going well.'),
    f('Proud', 'arch', 'You did something hard and you know it.'),
    f('Hopeful', 'arch', 'Things could go well, and you can see how.'),
  ],
  [
    f('Annoyed', 'notch', 'Small things are getting under your skin.'),
    f('Uneasy', 'wave', 'Something feels off, even if you cannot say what.'),
    f('Irritated', 'notch', 'Patience is running thin today.'),
    f('Unsure', 'bite', 'Two minds about it, or more.'),
    f('Curious', 'tilt', 'You want to know more.'),
    f('Engaged', 'squircle', 'In it, and it holds your attention.'),
    f('Grateful', 'lobes', 'Aware of what others have given you.'),
    f('Happy', 'lobes', 'A good day, plainly.'),
  ],
  [
    f('Ashamed', 'bite', 'Wishing you could take something back.'),
    f('Disgusted', 'notch', 'Something sits badly with you.'),
    f('Troubled', 'wave', 'Something heavy is on your mind.'),
    f('Bored', 'squircle', 'Nothing here holds your interest.'),
    f('Okay', 'squircle', 'Neither good nor bad, just fine.'),
    f('Content', 'arch', 'Enough, just as it is.'),
    f('Pleased', 'arch', 'Something went the way you wanted.'),
    f('Loved', 'lobes', 'Cared for, and you can feel it.'),
  ],
  [
    f('Lonely', 'bite', 'Missing people, even with people around.'),
    f('Gloomy', 'arch', 'A grey sky over the whole day.'),
    f('Down', 'arch', 'Low, without a clear reason.'),
    f('Apathetic', 'squircle', 'Hard to care about much right now.'),
    f('Steady', 'squircle', 'Even, balanced, on solid ground.'),
    f('Calm', 'squircle', 'Quiet inside; nothing is pulling at you.'),
    f('Relaxed', 'lobes', 'Loose and easy, nothing to prove.'),
    f('Secure', 'arch', 'Safe where you are.'),
  ],
  [
    f('Hopeless', 'bite', 'Hard to see a way through.'),
    f('Sad', 'arch', 'A loss or a letdown that weighs on you.'),
    f('Lost', 'bite', 'Not sure where you are headed.'),
    f('Numb', 'arch', 'Little feeling either way, as if muted.'),
    f('Tired', 'arch', 'Running low; rest would help.'),
    f('Mellow', 'wave', 'Easygoing and unhurried.'),
    f('Peaceful', 'lobes', 'At ease with yourself and around you.'),
    f('Serene', 'squircle', 'Still and clear, like flat water.'),
  ],
  [
    f('Despair', 'bite', 'Everything feels too heavy to lift.'),
    f('Miserable', 'notch', 'Low and uncomfortable all over.'),
    f('Drained', 'arch', 'Nothing left in the tank.'),
    f('Exhausted', 'arch', 'Past tired; the body wants to stop.'),
    f('Sleepy', 'wave', 'Eyes heavy, thoughts slow.'),
    f('Restful', 'lobes', 'Recovering, gently.'),
    f('Cozy', 'squircle', 'Warm, wrapped up, at home.'),
    f('Tranquil', 'lobes', 'Calm all the way down.'),
  ],
]

export const COLS = FEELINGS[0]!.length
export const ROWS = FEELINGS.length

/** Every feeling, row by row. A bubble's index is its place in this list. */
export const FEELING_LIST: ReadonlyArray<Feeling> = FEELINGS.flat()

// THE HEX GRID

/** Bubble diameter at scale 1, in points. */
export const BUBBLE = 70
/** From one bubble's middle to the next in a row. */
export const PITCH = 84
/** Between rows: a hex grid packs rows closer than the pitch. */
export const ROW_PITCH = (PITCH * Math.sqrt(3)) / 2
/** Space around the grid inside the field's plane. */
export const MARGIN = PITCH / 2

export interface Point {
  readonly x: number
  readonly y: number
}

/** The middle of the bubble at `col`, `row` on the plane. Odd rows sit half a pitch to the right. */
export const hexCentre = (col: number, row: number): Point => ({
  x: MARGIN + col * PITCH + (row % 2 === 1 ? PITCH / 2 : 0),
  y: MARGIN + row * ROW_PITCH,
})

/** Every bubble's middle on the plane, in `FEELING_LIST` order. */
export const hexLayout = (cols = COLS, rows = ROWS): ReadonlyArray<Point> =>
  Array.from({ length: cols * rows }, (_, index) => hexCentre(index % cols, Math.floor(index / cols)))

export const LAYOUT = hexLayout()

/** The plane's size, so it holds every bubble and the margin. */
export const PLANE = {
  width: 2 * MARGIN + (COLS - 1) * PITCH + PITCH / 2,
  height: 2 * MARGIN + (ROWS - 1) * ROW_PITCH,
}

// WHICH BUBBLE IS IN THE MIDDLE

/** Where the plane goes so that bubble `index` is at `centre`. */
export const offsetFor = (index: number, centre: Point, layout: ReadonlyArray<Point> = LAYOUT): Point => ({
  x: centre.x - layout[index]!.x,
  y: centre.y - layout[index]!.y,
})

/** The bubble nearest `centre` with the plane moved by `offset`. On a tie, the first. */
export const nearestTo = (offset: Point, centre: Point, layout: ReadonlyArray<Point> = LAYOUT): number => {
  let best = 0
  let bestDistance = Infinity
  layout.forEach((at, index) => {
    const distance = Math.hypot(at.x + offset.x - centre.x, at.y + offset.y - centre.y)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  })
  return best
}

/**
 * How fast a flick slows down on the sand table: much faster than a scroll
 * view (0.998) or even its "fast" rate (0.99), so a flick slides a short
 * way. At 0.985 a flick at 1,000 points per second slides about 66 points.
 */
export const SAND_RATE = 0.985

/**
 * Where a release comes to rest: the flick is projected at the sand rate,
 * then the bubble nearest the middle at that point is picked, and the
 * plane goes to put it exactly in the middle.
 */
export const glideTarget = (
  offset: Point,
  velocity: Point,
  centre: Point,
  layout: ReadonlyArray<Point> = LAYOUT,
): { readonly index: number; readonly projected: Point; readonly offset: Point } => {
  const projected = { x: project(offset.x, velocity.x, SAND_RATE), y: project(offset.y, velocity.y, SAND_RATE) }
  const index = nearestTo(projected, centre, layout)
  return { index, projected, offset: offsetFor(index, centre, layout) }
}

/**
 * How far the plane may go: from the last bubble in the middle to the
 * first, on each axis. Past these, the drag rubber-bands.
 */
export const offsetBounds = (centre: Point, layout: ReadonlyArray<Point> = LAYOUT) => {
  const xs = layout.map(at => centre.x - at.x)
  const ys = layout.map(at => centre.y - at.y)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
}

// THE LENS

export const SCALE_MAX = 1.2
export const SCALE_MIN = 0.5
/** How quickly bubbles shrink away from the middle, in points. */
export const LENS = 170

/** A bubble's scale at `distance` points from the middle: largest there, falling off smoothly. */
export const scaleAt = (distance: number): number =>
  SCALE_MIN + (SCALE_MAX - SCALE_MIN) * Math.exp(-((distance / LENS) ** 2))

// COLOUR

/**
 * The mood model's colours on a 3 by 3 grid: rows from most energy (top)
 * to least, columns from unpleasant to pleasant. Between them colours
 * blend smoothly. The middle row and column are muted so no blend passes
 * through purple: red and blue never meet directly.
 */
const GRID: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  [
    [0xd9, 0x6a, 0x52],
    [0xe2, 0x92, 0x52],
    [0xe6, 0xbe, 0x5c],
  ],
  [
    [0x9e, 0x8b, 0x7d],
    [0xb3, 0xad, 0xa0],
    [0x9c, 0xba, 0x7c],
  ],
  [
    [0x5f, 0x7f, 0xa8],
    [0x6c, 0x9a, 0xa3],
    [0x5f, 0xa3, 0x8e],
  ],
]

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')

/**
 * The colour of a mood: `valence` from -1 (unpleasant) to 1 (pleasant),
 * `energy` from -1 (low) to 1 (high). Blended between the nearest four
 * colours of the grid.
 */
export const moodColor = (valence: number, energy: number): string => {
  const gx = (Math.min(1, Math.max(-1, valence)) + 1) * 1 // 0 to 2
  const gy = (1 - Math.min(1, Math.max(-1, energy))) * 1 // 0 (high) to 2 (low)
  const x0 = Math.min(1, Math.floor(gx))
  const y0 = Math.min(1, Math.floor(gy))
  const tx = gx - x0
  const ty = gy - y0
  const at = (x: number, y: number) => GRID[y]![x]!
  const rgb = [0, 1, 2].map(c => {
    const top = at(x0, y0)[c]! * (1 - tx) + at(x0 + 1, y0)[c]! * tx
    const bottom = at(x0, y0 + 1)[c]! * (1 - tx) + at(x0 + 1, y0 + 1)[c]! * tx
    return top * (1 - ty) + bottom * ty
  })
  return `#${rgb.map(hex2).join('')}`
}

/** Where a bubble sits in the mood model, from its place in the grid. */
export const moodOf = (index: number): { readonly valence: number; readonly energy: number } => {
  const col = index % COLS
  const row = Math.floor(index / COLS)
  return { valence: (col / (COLS - 1)) * 2 - 1, energy: 1 - (row / (ROWS - 1)) * 2 }
}

export const colorOf = (index: number): string => {
  const { valence, energy } = moodOf(index)
  return moodColor(valence, energy)
}

// OUTLINES

/** Points in every outline, so any two can turn into each other point by point. */
export const OUTLINE_POINTS = 72

/** The distance from the middle at angle `a` (radians; 0 points right, y grows down), 1 at most. */
const radiusOf = (kind: ShapeKind | 'circle', a: number): number => {
  switch (kind) {
    case 'circle':
      return 1
    case 'squircle': {
      // A superellipse, n = 4: a square with soft corners.
      const n = 4
      return 1 / (Math.abs(Math.cos(a)) ** n + Math.abs(Math.sin(a)) ** n) ** (1 / n)
    }
    case 'notch': {
      // A circle with a soft V cut in at the top.
      const d = Math.atan2(Math.sin(a + Math.PI / 2), Math.cos(a + Math.PI / 2))
      return 1 - 0.4 * Math.exp(-((d / 0.3) ** 2))
    }
    case 'wave':
      return 0.92 + 0.08 * Math.cos(8 * a)
    case 'bite': {
      // A circle with a round bite out of its right side.
      const cx = 1.0
      const cy = -0.15
      const rb = 0.48
      const along = Math.cos(a) * cx + Math.sin(a) * cy
      const disc = along * along - (cx * cx + cy * cy - rb * rb)
      if (disc <= 0) return 1
      const enter = along - Math.sqrt(disc)
      return enter > 0 && enter < 1 ? Math.max(enter, 0.35) : 1
    }
    case 'lobes':
      return 0.86 + 0.14 * Math.cos(4 * a + Math.PI / 4)
    case 'arch':
      // Round on top, flat along the bottom.
      return Math.sin(a) > 0 ? Math.min(1, 0.62 / Math.sin(a)) : 1
    case 'tilt':
      // A rounded triangle, point up.
      return 0.84 + 0.16 * Math.cos(3 * a + Math.PI / 2)
  }
}

const peaks = new Map<string, number>()
/** The largest radius a kind reaches, so every outline fills the same circle. */
const peakOf = (kind: ShapeKind | 'circle'): number => {
  const known = peaks.get(kind)
  if (known !== undefined) return known
  let peak = 0
  for (let i = 0; i < OUTLINE_POINTS * 8; i++) peak = Math.max(peak, radiusOf(kind, (i / (OUTLINE_POINTS * 8)) * 2 * Math.PI))
  peaks.set(kind, peak)
  return peak
}

/**
 * An outline `size` points across, centred in a `size` box, as x, y, x,
 * y, ... with `OUTLINE_POINTS` points starting at the top and going round
 * clockwise. Every kind fits the same circle.
 */
export const outlineOf = (kind: ShapeKind | 'circle', size: number): ReadonlyArray<number> => {
  const out: Array<number> = []
  const r = size / 2
  const peak = peakOf(kind)
  for (let i = 0; i < OUTLINE_POINTS; i++) {
    const a = -Math.PI / 2 + (i / OUTLINE_POINTS) * 2 * Math.PI
    const k = radiusOf(kind, a) / peak
    out.push(round(r + r * k * Math.cos(a)), round(r + r * k * Math.sin(a)))
  }
  return out
}

const round = (n: number) => Math.round(n * 100) / 100
