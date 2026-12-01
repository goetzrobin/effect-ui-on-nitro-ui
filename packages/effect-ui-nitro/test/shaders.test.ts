/**
 * The Shaders screen: the thinking indicator and the grain panel are
 * shader views that need nothing from JavaScript once made.
 */
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { Shaders } from '../playground/shaders.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

describe('the Shaders screen', () => {
  it('thinking: a thinking shader that asks for no frames; it goes when the answer arrives', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Shaders, { shaderSupport: 'gpu' })
        const bar = app.view('thinking-bar')
        expect(bar.kind).toBe('ShaderView')
        expect(bar.shader).toBe('thinking')
        expect(app.text('thinking')).toBe('Thinking')
        expect(app.phone.pendingFrames()).toBe(0)
        expect(bar.phaseTargets).toEqual([])
        yield* app.press('shaders-thinking')
        expect(app.has('thinking')).toBe(false)
        yield* app.press('shaders-thinking')
        expect(app.view('thinking-bar').shader).toBe('thinking')
      }),
    ))

  it('grain: a button changes the intensity uniform on the same view', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Shaders, { shaderSupport: 'gpu' })
        const grain = app.view('shaders-grain')
        expect(grain.shader).toBe('noise')
        expect(grain.intensity).toBe(0.35)
        yield* app.press('shaders-grain-strong')
        expect(app.view('shaders-grain')).toBe(grain)
        expect(grain.intensity).toBe(1)
      }),
    ))
})
