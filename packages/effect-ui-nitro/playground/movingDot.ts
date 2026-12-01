/**
 * A dot that JavaScript moves across a track on every frame, back and
 * forth. While the main thread is busy no frame comes, so the dot stops,
 * then jumps: a freeze you can see without reading a number. The Search
 * and Frame budget screens both show it.
 */
import { Component, Mount } from '@effect/ui'
import { Effect } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import * as Look from './look.ts'

export const DOT = 14
/** One trip across the track, in ms. */
export const TRIP_MS = 1200

/**
 * Moves the dot by time, on every frame. It calls `setTranslation` on the
 * native view directly: no Message, no Model change, no Effect UI draw. A
 * draw per frame would be work on the very thread these screens measure,
 * and would make the dot a test of the renderer rather than of the main
 * thread. The position comes from the clock, so after a stall the dot
 * jumps to where it should be.
 */
const MoveDot = Mount.make('MovingDot/move', {}, (node: Nitro.Node) =>
  Effect.gen(function* () {
    const host = yield* Nitro.Host
    const { natives } = host
    const dot = host.viewOf(node)
    const track = node.parent === undefined ? undefined : host.viewOf(node.parent)
    if (dot === undefined) return Component.noop
    const start = natives.now()
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        let id = 0
        const tick = (): void => {
          // The track's width is read each frame: it is known only after layout, and can change.
          const travel = Math.max(0, (track?.getFrame().width ?? 0) - 2 * PAD - DOT)
          const phase = ((natives.now() - start) / TRIP_MS) % 2
          dot.setTranslation(travel * (phase < 1 ? phase : 2 - phase), 0, 0)
          id = natives.requestAnimationFrame(tick)
        }
        id = natives.requestAnimationFrame(tick)
        return () => natives.cancelAnimationFrame(id)
      }),
      stop => Effect.sync(stop),
    )
    return yield* Effect.never
  }),
)

const PAD = 4

/** The track and its dot. The dot's testID is `${prefix}-dot`. */
export const movingDot = <Msg>(h: Nitro.H<Msg>, prefix: string) =>
  h.view
    .testId(`${prefix}-track`)
    .layout({ height: DOT + 2 * PAD, padding: PAD, justifyContent: 'center' })
    .style({ background: Look.WASH, cornerRadius: DOT / 2 + PAD })
    .children(
      h.view
        .testId(`${prefix}-dot`)
        .layout({ width: DOT, height: DOT })
        .style({ background: Look.INK, cornerRadius: DOT / 2 })
        .onMount(MoveDot()),
    )
