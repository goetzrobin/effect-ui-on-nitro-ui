/**
 * Counts late frames while a screen is open.
 *
 * It asks for every frame with `requestAnimationFrame` and keeps the time
 * between two. On a 60 Hz screen a frame is 16.7 ms; on a 120 Hz screen,
 * 8.3 ms. A gap longer than `LATE_MS` means JavaScript held the main thread
 * and the screen missed at least one frame. Here JavaScript and UIKit share
 * that thread, so a late frame here is a frame the screen did not draw.
 */
import { Effect, Queue, Stream } from 'effect'

import type { Natives } from '../src/nitro/types.ts'

/** Longer than one 60 Hz frame, with room for timer noise. */
export const LATE_MS = 25

export interface MeterReading {
  readonly late: number
  readonly worstMs: number
}

/** A reading every `everyMs`, totals since the stream started. Stops asking for frames when the stream ends. */
export const frameMeter = (natives: Natives, everyMs = 250): Stream.Stream<MeterReading> =>
  Stream.callback<MeterReading>(queue =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let late = 0
        let worst = 0
        let last = natives.now()
        let lastReport = last
        let id = 0
        const tick = (): void => {
          const at = natives.now()
          const gap = at - last
          last = at
          if (gap > LATE_MS) late++
          if (gap > worst) worst = gap
          if (at - lastReport >= everyMs) {
            lastReport = at
            Queue.offerUnsafe(queue, { late, worstMs: Math.round(worst) })
          }
          id = natives.requestAnimationFrame(tick)
        }
        id = natives.requestAnimationFrame(tick)
        return () => natives.cancelAnimationFrame(id)
      }),
      stop => Effect.sync(stop),
    ),
  )
