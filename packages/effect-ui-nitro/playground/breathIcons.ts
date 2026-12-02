/**
 * Small line drawings under a breathing cue: a nose (breathe in through
 * it), a mouth (breathe out through it) and a check (done). Each is drawn
 * by a `morph` element, so one turns into the next on the phone's side.
 *
 * A morph blends outlines point by point, so every drawing here has the
 * same number of points. An open line (the nose, the check) is traced out
 * and back, so its closed outline drawn as a stroke looks like one line.
 */
export const ICON = 28
/** Points along an open line; traced out and back it makes 2 * (LINE - 1) points. */
const LINE = 24
export const ICON_POINTS = 2 * (LINE - 1)

type P = readonly [number, number]

/** `count` points spaced evenly along a path through `points`, ends included. */
const resample = (points: ReadonlyArray<P>, count: number): Array<P> => {
  const lengths = [0]
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]))
  }
  const total = lengths.at(-1)!
  const out: Array<P> = []
  let segment = 1
  for (let k = 0; k < count; k++) {
    const at = (k / (count - 1)) * total
    while (segment < points.length - 1 && lengths[segment]! < at) segment++
    const a = points[segment - 1]!
    const b = points[segment]!
    const span = lengths[segment]! - lengths[segment - 1]!
    const t = span === 0 ? 0 : (at - lengths[segment - 1]!) / span
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
  }
  return out
}

const flat = (points: ReadonlyArray<P>): ReadonlyArray<number> =>
  points.flatMap(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])

/** An open line as a closed outline: out along it, then back. */
const openLine = (points: ReadonlyArray<P>): ReadonlyArray<number> => {
  const there = resample(points, LINE)
  return flat([...there, ...there.slice(1, -1).reverse()])
}

/** A closed loop, `ICON_POINTS` points round. */
const loop = (points: ReadonlyArray<P>): ReadonlyArray<number> => flat(resample([...points, points[0]!], ICON_POINTS + 1).slice(0, -1))

/** The side of a nose and its nostrils, in a 28 point box. */
export const NOSE = openLine([
  [11, 3],
  [10, 10],
  [7.5, 15],
  [5.5, 18.5],
  [6.5, 21.5],
  [9.5, 22],
  [11.5, 20.5],
  [14, 22.5],
  [16.5, 20.5],
  [18.5, 22],
  [21.5, 21.5],
  [22.5, 18.5],
  [20.5, 15],
  [18, 10],
  [17, 3],
])

/** Lips, closed: a bow on top, a curve below. */
export const MOUTH = loop([
  [3, 14],
  [7, 10.5],
  [10.5, 9.5],
  [14, 11],
  [17.5, 9.5],
  [21, 10.5],
  [25, 14],
  [21.5, 17.5],
  [14, 19.5],
  [6.5, 17.5],
])

export const CHECK = openLine([
  [6, 14.5],
  [11.5, 20],
  [22.5, 8],
])

/** A bookmark's outline, for the library's cards: drawn as a line when not saved, filled when saved. */
export const BOOKMARK = loop([
  [8, 4],
  [20, 4],
  [20, 24],
  [14, 19],
  [8, 24],
])
