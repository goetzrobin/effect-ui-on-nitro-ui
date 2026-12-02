/**
 * The Breathing library on the fake phone: each card's preview shape, the
 * bookmarks, opening a session, and the menu with the breathing screens
 * in their places.
 */
import { Effect, Layer } from 'effect'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it } from 'vitest'

import { App } from '../playground/app.ts'
import { CARDS, BreathingLibrary } from '../playground/breathingLibrary.ts'
import { forms } from '../playground/breathForms.ts'
import { FrameBudget } from '../src/FrameBudget.ts'
import type { FakePhoneOptions } from '../src/testing/FakeNitro.ts'
import { makeFakePhone } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const start = (options: FakePhoneOptions = {}) =>
  Effect.gen(function* () {
    const clock = yield* Layer.build(TestClock.layer())
    const app = yield* NitroTest.mount(BreathingLibrary, { shaderSupport: options.shader ?? 'gpu' }, options).pipe(
      Effect.provideContext(clock),
    )
    const wait = (ms: number) => TestClock.adjust(ms).pipe(Effect.provideContext(clock), Effect.andThen(app.settle))
    const saved = () => app.root.model()!.saved
    const filled = (pattern: string) => app.phone.fluid!.shapeOf(app.view(`library-${pattern}-bookmark`))?.fill
    return { app, wait, saved, filled }
  })

describe('the Breathing library', () => {
  it('has a card per pattern, each with its own dot form', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start()
        expect(CARDS.map(each => [each.pattern, each.form])).toEqual([
          ['sigh', 'bloom'],
          ['box', 'cube'],
          ['478', 'sphere'],
          ['coherent', 'sparseSphere'],
        ])
        const shaders = CARDS.map(each => app.view(`library-${each.pattern}-preview`))
        expect(shaders.map(each => each.shader)).toEqual(['bloom', 'cube', 'sphere', 'sphere'])
        // The two spheres differ: 4-7-8's is dense, coherent's sparse.
        expect(shaders[2]!.count).toBe(forms.sphere.count)
        expect(shaders[3]!.count).toBe(forms.sparseSphere.count)
        expect(shaders[2]!.count).toBeGreaterThan(2 * shaders[3]!.count)
        // One GPU view per card, and nothing else draws a shader.
        expect(app.handle.stats.shaders).toBe(CARDS.length)
      }),
    ))

  it('the previews breathe on their own: idle, and never sent a phase target', () =>
    run(
      Effect.gen(function* () {
        const { app, wait } = yield* start()
        yield* wait(60_000)
        for (const each of CARDS) {
          const preview = app.view(`library-${each.pattern}-preview`)
          expect(preview.idle).toBe(true)
          expect(preview.phaseTargets).toEqual([])
        }
      }),
    ))

  it('a bookmark toggles its own card and no other', () =>
    run(
      Effect.gen(function* () {
        const { app, saved, filled } = yield* start()
        expect(saved()).toEqual({ sigh: false, box: false, '478': false, coherent: false })
        yield* app.press('library-box-save')
        expect(saved()).toEqual({ sigh: false, box: true, '478': false, coherent: false })
        expect(filled('box')).toBe(0x111111ff)
        expect(filled('sigh')).toBe(0x11111100)
        yield* app.press('library-coherent-save')
        yield* app.press('library-box-save')
        expect(saved()).toEqual({ sigh: false, box: false, '478': false, coherent: true })
        // Saving does not open the card.
        expect(app.root.model()!.open).toBe(null)
      }),
    ))

  it('tapping a card opens that pattern at full size, with its cues; Back returns to the cards', () =>
    run(
      Effect.gen(function* () {
        const { app, wait } = yield* start()
        yield* app.press('library-sigh')
        expect(app.has('library-sigh-preview')).toBe(false)
        expect(app.handle.stats.shaders).toBe(1)
        const shape = app.view('breath-orb')
        expect(shape.shader).toBe('bloom')
        expect(shape.idle).toBe(false)
        expect(app.text('breath-detail')).toBe('Physiological sigh. Press Start.')
        yield* app.press('breath-start')
        expect(app.text('breath-cue')).toBe('Inhale')
        yield* wait(2_000)
        expect(app.text('breath-cue')).toBe('Inhale a bit more')
        yield* app.press('library-back')
        expect(app.has('library-sigh-preview')).toBe(true)

        yield* app.press('library-478')
        expect(app.view('breath-orb').shader).toBe('sphere')
        expect(app.view('breath-orb').count).toBe(forms.sphere.count)
        expect(app.text('breath-detail')).toBe('4-7-8. Press Start.')
        yield* app.press('library-back')
        yield* app.press('library-coherent')
        yield* app.press('breath-start')
        expect(app.text('breath-detail')).toBe('5.5 seconds. Round 1.')
        yield* wait(5_500)
        expect(app.text('breath-cue')).toBe('Breathe out')
        yield* app.press('library-back')
        yield* app.press('library-box')
        expect(app.view('breath-orb').shader).toBe('cube')
      }),
    ))

  it('bookmarks are kept while a session is open', () =>
    run(
      Effect.gen(function* () {
        const { app, saved } = yield* start()
        yield* app.press('library-478-save')
        yield* app.press('library-478')
        yield* app.press('library-back')
        expect(saved()['478']).toBe(true)
      }),
    ))

  it('without GPU shaders, each card shows a still orb', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start({ shader: 'plain' })
        for (const each of CARDS) expect(app.view(`library-${each.pattern}-preview`).shader).toBe('breath')
      }),
    ))
})

describe('the menu', () => {
  it('lists Breathing library above the breathing screens, then Dot sphere, Flower breathing and Mood map after Breathing', () =>
    run(
      Effect.gen(function* () {
        const phone = makeFakePhone()
        const app = yield* NitroTest.mount(App, { glassSupported: false, hasSheets: true, topInset: 0, shaderSupport: 'gpu', seed: 1 }, { phone }).pipe(
          Effect.provide(FrameBudget.layer(phone, { budgetMs: 6 })),
        )
        const order = ['BreathingLibrary', 'Breathing', 'DotSphere', 'Flower', 'MoodMap']
        const list = app.view('menu-Breathing').parent!
        const places = order.map(screen => list.children.indexOf(app.view(`menu-${screen}`)))
        expect(places).toEqual([...places].sort((a, b) => a - b))
        expect(places.at(-1)! - places[0]!).toBe(order.length - 1)
        yield* app.press('menu-DotSphere')
        expect(app.text('title')).toBe('Dot sphere')
        expect(app.view('breath-orb').shader).toBe('sphere')
        yield* app.press('back')
        yield* app.press('menu-Flower')
        expect(app.view('breath-orb').shader).toBe('bloom')
        expect(app.text('breath-detail')).toBe('Physiological sigh. Press Start.')
      }),
    ))
})
