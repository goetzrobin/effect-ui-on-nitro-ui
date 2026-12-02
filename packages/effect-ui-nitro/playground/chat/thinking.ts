/**
 * The thinking indicator: three dots that fade in and out in turn while a
 * reply has not sent its first word.
 *
 * It is its own small function so it can be swapped for another view (the
 * Metal shader view being built in `packages/nitro-shader-view` is one
 * candidate). Anything that fills `SIZE` points high works.
 *
 * The dots are faded by JavaScript on every frame: a Mount sets each dot's
 * `opacity` from the clock, with no Message and no draw, as the moving dot
 * on the Search screen does. Nitro UI's `View.animate` has no repeat, so a
 * loop on the native side would need a new animation each time one ends.
 */
import { Component, Mount } from '@effect/ui'
import { Effect } from 'effect'

import * as Nitro from '../../src/Nitro.ts'
import * as Look from '../look.ts'

export const DOT = 7
export const SIZE = 20
/** One wave across the three dots, in ms. */
export const WAVE_MS = 1200
const LOW = 0.25

/** A dot's opacity at `ms`: each dot is a third of a wave behind the one before. */
export const opacityAt = (ms: number, dot: number): number => {
  const phase = (((ms / WAVE_MS - dot / 3) % 1) + 1) % 1
  // Up and down once per wave, as a cosine: soft at both ends.
  return LOW + (1 - LOW) * (0.5 - 0.5 * Math.cos(phase * 2 * Math.PI))
}

const Fade = Mount.make('Thinking/fade', {}, (node: Nitro.Node) =>
  Effect.gen(function* () {
    const host = yield* Nitro.Host
    const { natives } = host
    const dots = node.children.map(child => host.viewOf(child)).filter(view => view !== undefined)
    if (dots.length === 0) return Component.noop
    const start = natives.now()
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        let id = 0
        const tick = (): void => {
          const ms = natives.now() - start
          dots.forEach((dot, index) => {
            dot.opacity = opacityAt(ms, index)
          })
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

/** Three dots that fade in turn. The row's testID is `id`. */
export const thinking = <Msg>(h: Nitro.H<Msg>, id: string) =>
  h.view
    .testId(id)
    .layout({ height: SIZE, flexDirection: 'row', alignItems: 'center', gap: 5 })
    .onMount(Fade())
    .children(
      ...[0, 1, 2].map(index =>
        h.view
          .testId(`${id}-${index}`)
          .layout({ width: DOT, height: DOT })
          .style({ background: Look.DIM, cornerRadius: DOT / 2, opacity: LOW }),
      ),
    )
