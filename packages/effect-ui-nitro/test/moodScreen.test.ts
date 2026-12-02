/**
 * The Mood map screen on the fake phone: a drag, a release, the glide and
 * the settle, with the phases Effect UI keeps, the pill, a tap on a bubble,
 * and the morph asked of nitro-fluid on the new middle bubble and undone on
 * the old one. Effect's clock is a TestClock for the pill's delay; the
 * fake phone's frame clock plays the snap.
 */
import { Effect, Layer } from 'effect'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it } from 'vitest'

import { App } from '../playground/app.ts'
import { BUBBLE, FEELING_LIST, LAYOUT, nearestTo, outlineOf, PITCH } from '../playground/moodMap.ts'
import { MoodMap, PILL_DELAY_MS, PILL_HIDDEN, SNAP, START } from '../playground/moodScreen.ts'
import { FrameBudget } from '../src/FrameBudget.ts'
import { makeFakePhone } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const start = () =>
  Effect.gen(function* () {
    const clock = yield* Layer.build(TestClock.layer())
    const phone = makeFakePhone()
    const app = yield* NitroTest.mount(MoodMap, {}, { phone }).pipe(Effect.provideContext(clock))
    const wait = (ms: number) => TestClock.adjust(ms).pipe(Effect.provideContext(clock), Effect.andThen(app.settle))
    const fluid = phone.fluid!
    const field = () => app.view('mood-field')
    const plane = () => app.view('mood-plane')
    const centre = () => {
      const { width, height } = field().getFrame()
      return { x: width / 2, y: height / 2 }
    }
    /** The bubble in the middle of the field now, from where the plane is. */
    const middle = () => nearestTo({ x: plane().translation.x, y: plane().translation.y }, centre())
    /** Plays frames until the snap ends. */
    const playSnap = Effect.gen(function* () {
      for (let i = 0; i < Math.ceil((SNAP.duration * 1000) / 16) + 2; i++) yield* app.frame(16)
    })
    const caption = () => app.text('mood-caption')
    const pillUp = () => app.view('mood-pill').translation.y === 0
    const outlineOfBubble = (index: number) => fluid.shapeOf(app.view(`mood-${index}`))?.points
    return { app, phone, fluid, wait, field, plane, centre, middle, playSnap, caption, pillUp, outlineOfBubble }
  })

describe('the Mood map screen', () => {
  it('opens with Okay in the middle, in its own shape, and the pill down', () =>
    run(
      Effect.gen(function* () {
        const { app, middle, pillUp, outlineOfBubble } = yield* start()
        yield* app.frame(16)
        expect(FEELING_LIST[START]!.word).toBe('Okay')
        expect(middle()).toBe(START)
        expect(outlineOfBubble(START)).toEqual(outlineOf(FEELING_LIST[START]!.shape, BUBBLE))
        expect(outlineOfBubble(START + 1)).toEqual(outlineOf('circle', BUBBLE))
        expect(pillUp()).toBe(false)
        expect(app.view('mood-pill').translation.y).toBe(PILL_HIDDEN)
      }),
    ))

  it('the field follows the finger one to one, and bubbles are larger near the middle', () =>
    run(
      Effect.gen(function* () {
        const { app, plane } = yield* start()
        yield* app.frame(16)
        const before = { ...plane().translation }
        yield* app.pan('mood-field', 'began', { x: 0, y: 0 })
        yield* app.pan('mood-field', 'changed', { x: -30, y: 12 })
        expect(plane().translation.x).toBe(before.x - 30)
        expect(plane().translation.y).toBe(before.y + 12)
        const middleScale = app.view(`mood-${START}`).scale.x
        const farScale = app.view('mood-0').scale.x
        expect(middleScale).toBeGreaterThan(1)
        expect(farScale).toBeLessThan(middleScale)
      }),
    ))

  it('drag, release, glide, settle: Dragging, then Gliding, then Settled with the pill after its delay', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, middle, playSnap, pillUp } = yield* start()
        yield* app.frame(16)
        const phase = () => app.root.model()!.phase
        yield* app.pan('mood-field', 'began', { x: 0, y: 0 })
        expect(phase()._tag).toBe('Dragging')
        // Most of a bubble to the left, then a firm flick: the plane goes left, so a bubble on the right comes in.
        yield* app.pan('mood-field', 'changed', { x: -PITCH * 0.4, y: 0 })
        yield* app.pan('mood-field', 'ended', { x: -PITCH * 0.4, y: 0 }, { x: -1000, y: 0 })
        expect(phase()).toEqual({ _tag: 'Gliding', target: START + 1 })
        expect(pillUp()).toBe(false)
        yield* playSnap
        expect(phase()).toEqual({ _tag: 'Settled', index: START + 1 })
        expect(middle()).toBe(START + 1)
        // Settled, but the pill waits for its delay.
        expect(pillUp()).toBe(false)
        yield* wait(PILL_DELAY_MS - 1)
        expect(pillUp()).toBe(false)
        yield* wait(1)
        expect(pillUp()).toBe(true)
        expect(app.text('mood-pill-word')).toBe(FEELING_LIST[START + 1]!.word)
        expect(app.text('mood-pill-about')).toBe(FEELING_LIST[START + 1]!.about)
        // The field moves: the pill goes at once.
        yield* app.pan('mood-field', 'began', { x: 0, y: 0 })
        expect(pillUp()).toBe(false)
      }),
    ))

  it('a glide carries the release speed into the snap, and lands exactly on the bubble', () =>
    run(
      Effect.gen(function* () {
        const { app, plane, centre, playSnap } = yield* start()
        yield* app.frame(16)
        const at = { ...plane().translation }
        yield* app.pan('mood-field', 'began', { x: 0, y: 0 })
        yield* app.pan('mood-field', 'changed', { x: -10, y: 0 })
        yield* app.pan('mood-field', 'ended', { x: -10, y: 0 }, { x: -1000, y: 0 })
        const target = LAYOUT[START + 1]!
        const goal = centre().x - target.x
        // One frame in, a release at speed has moved further than a spring from rest would.
        yield* app.frame(16)
        const fast = at.x - 10 - plane().translation.x
        expect(fast).toBeGreaterThan(10)
        yield* playSnap
        expect(plane().translation.x).toBeCloseTo(goal, 6)
        expect(goal).toBeLessThan(at.x)
      }),
    ))

  it('a finger down during the glide stops the field under it', () =>
    run(
      Effect.gen(function* () {
        const { app, plane } = yield* start()
        yield* app.frame(16)
        yield* app.pan('mood-field', 'began', { x: 0, y: 0 })
        yield* app.pan('mood-field', 'ended', { x: 0, y: 0 }, { x: -2500, y: 0 })
        yield* app.frame(16)
        yield* app.frame(16)
        const caughtAt = plane().translation.x
        yield* app.pan('mood-field', 'began', { x: 0, y: 0 })
        expect(app.root.model()!.phase._tag).toBe('Dragging')
        yield* app.frame(16)
        yield* app.frame(16)
        expect(plane().translation.x).toBe(caughtAt)
      }),
    ))

  it('tapping a bubble snaps it to the middle and selects it', () =>
    run(
      Effect.gen(function* () {
        const { app, middle, playSnap } = yield* start()
        yield* app.frame(16)
        const index = START - 9
        yield* app.press(`mood-${index}`)
        expect(app.root.model()!.phase).toEqual({ _tag: 'Gliding', target: index })
        yield* playSnap
        expect(middle()).toBe(index)
        expect(app.root.model()!.phase).toEqual({ _tag: 'Settled', index })
      }),
    ))

  it('the morph is asked for on the new middle bubble and undone on the old one', () =>
    run(
      Effect.gen(function* () {
        const { app, fluid, playSnap, outlineOfBubble } = yield* start()
        yield* app.frame(16)
        const index = START + 8
        const calls = fluid.shapes.length
        yield* app.press(`mood-${index}`)
        yield* playSnap
        const asked = fluid.shapes.slice(calls)
        const newBubble = app.view(`mood-${index}`)
        const oldBubble = app.view(`mood-${START}`)
        expect(asked.find(each => each.view === newBubble)?.to.points).toEqual(outlineOf(FEELING_LIST[index]!.shape, BUBBLE))
        expect(asked.find(each => each.view === oldBubble)?.to.points).toEqual(outlineOf('circle', BUBBLE))
        expect(outlineOfBubble(index)).toEqual(outlineOf(FEELING_LIST[index]!.shape, BUBBLE))
        // Only those two bubbles changed shape.
        expect(new Set(asked.map(each => each.view)).size).toBe(2)
      }),
    ))

  it('the forward arrow names the chosen feeling', () =>
    run(
      Effect.gen(function* () {
        const { app, wait, playSnap, caption } = yield* start()
        yield* app.frame(16)
        yield* app.press(`mood-${START + 1}`)
        yield* playSnap
        yield* wait(PILL_DELAY_MS)
        yield* app.press('mood-forward')
        expect(caption()).toBe(`You chose ${FEELING_LIST[START + 1]!.word}.`)
      }),
    ))

  it('is in the playground menu, after Breathing', () =>
    run(
      Effect.gen(function* () {
        const phone = makeFakePhone()
        const app = yield* NitroTest.mount(App, { glassSupported: false, hasSheets: true, topInset: 0, shaderSupport: 'gpu', seed: 1 }, { phone }).pipe(
          Effect.provide(FrameBudget.layer(phone, { budgetMs: 6 })),
        )
        const list = app.view('menu-Breathing').parent!
        expect(list.children.indexOf(app.view('menu-MoodMap'))).toBeGreaterThan(list.children.indexOf(app.view('menu-Breathing')))
        yield* app.press('menu-MoodMap')
        expect(app.text('title')).toBe('Mood map')
        expect(app.has('mood-field')).toBe(true)
      }),
    ))
})
