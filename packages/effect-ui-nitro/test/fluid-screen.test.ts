/**
 * The Fluid screen on the fake phone: which way a card goes, which face a
 * flip lands on and which height the sheet rests at, for given releases,
 * and what a finger does to a view that is still moving.
 */
import { Effect } from 'effect'
import { project, rubberBand } from 'nitro-fluid/motion'
import { describe, expect, it } from 'vitest'

import { App } from '../playground/app.ts'
import { cardFate, flipTarget, SHEET_STOPS, sheetStop, THROWN_TO } from '../playground/fluid.ts'
import { FrameBudget } from '../src/FrameBudget.ts'
import { makeFakePhone } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const openFluid = (demo?: 'flip' | 'sheet') =>
  Effect.gen(function* () {
    const phone = makeFakePhone()
    const app = yield* NitroTest.mount(App, { glassSupported: false, hasSheets: true, topInset: 0, shaderSupport: 'gpu', seed: 1 }, { phone }).pipe(
      Effect.provide(FrameBudget.layer(phone, { budgetMs: 6 })),
    )
    yield* app.press('menu-Fluid')
    if (demo === 'flip') yield* app.press('fluid-flip-demo')
    if (demo === 'sheet') yield* app.press('fluid-sheet-demo')
    const fluid = phone.fluid!
    const at = (id: string) => fluid.current(app.view(id))
    /** The last spring started on the view with this testID. */
    const lastSpring = (id: string) => fluid.springs.filter(each => each.view === app.view(id)).at(-1)
    return { app, phone, fluid, at, lastSpring }
  })

describe('the Fluid decisions', () => {
  it('a card goes where its flick would land, not where it was let go', () => {
    expect(cardFate(40, 1200)).toBe('right')
    expect(cardFate(-120, -200)).toBe('left')
    // Let go past the line but moving back: it would land at 70, so it returns.
    expect(cardFate(170, -200)).toBe('back')
    // Let go on the right moving left fast: it would land at -229, so it is thrown left.
    expect(cardFate(170, -800)).toBe('left')
    expect(cardFate(100, -100)).toBe('back')
  })

  it('a flip lands on the face nearest where the turn would stop, one face at most', () => {
    expect(flipTarget(0, 60, 0)).toBe(0)
    expect(flipTarget(0, 60, 300)).toBe(180)
    expect(flipTarget(0, -30, -400)).toBe(-180)
    expect(flipTarget(180, 100, 0)).toBe(180)
    expect(flipTarget(0, 150, 5000)).toBe(180)
  })

  it('the sheet rests at the height nearest where the flick would land', () => {
    expect(sheetStop(SHEET_STOPS.low, -1500)).toBe('full')
    expect(sheetStop(SHEET_STOPS.low, -400)).toBe('middle')
    expect(sheetStop(SHEET_STOPS.full + 50, 400)).toBe('middle')
    expect(sheetStop(SHEET_STOPS.full, 1000)).toBe('low')
    expect(sheetStop(250, 0)).toBe('middle')
  })
})

describe('the Fluid screen', () => {
  it('cards: a flick throws the top card off at the finger\'s speed, the next grows, and then takes its place', () =>
    run(
      Effect.gen(function* () {
        const { app, fluid, at, lastSpring } = yield* openFluid()
        expect(app.text('fluid-card')).toBe('Spring')
        expect(at('fluid-card-under').scale).toBe(0.94)
        const before = app.handle.stats.dispatched
        yield* app.pan('fluid-card', 'began', { x: 0, y: 0 })
        yield* app.pan('fluid-card', 'changed', { x: 50, y: 4 })
        expect(app.handle.stats.dispatched).toBe(before)
        yield* app.pan('fluid-card', 'ended', { x: 60, y: 6 }, { x: 1500, y: 100 })
        const thrown = lastSpring('fluid-card')!
        expect(thrown.from.x).toBe(60)
        expect(thrown.to.x).toBe(THROWN_TO)
        expect(thrown.velocity.x).toBe(1500)
        expect(lastSpring('fluid-card-under')!.to.scale).toBe(1)
        expect(app.text('fluid-readout')).toContain('thrown right')
        expect(app.text('fluid-readout')).toContain('1,500 pt/s')
        yield* app.frame(700)
        expect(app.text('fluid-card')).toBe('Flick')
        expect(at('fluid-card')).toMatchObject({ x: 0, scale: 1 })
        expect(at('fluid-card-under').scale).toBe(0.94)
        void fluid
      }),
    ))

  it('cards: a gentle release springs back with the finger\'s velocity, and the card stays on top', () =>
    run(
      Effect.gen(function* () {
        const { app, lastSpring } = yield* openFluid()
        yield* app.pan('fluid-card', 'began', { x: 0, y: 0 })
        yield* app.pan('fluid-card', 'ended', { x: 100, y: 0 }, { x: -100, y: 0 })
        const back = lastSpring('fluid-card')!
        expect(back.to.x).toBe(0)
        expect(back.velocity.x).toBe(-100)
        expect(back.relative.x).toBeCloseTo(1, 9)
        expect(lastSpring('fluid-card-under')).toBeUndefined()
        expect(app.text('fluid-readout')).toContain('back to the stack')
        yield* app.frame(700)
        expect(app.text('fluid-card')).toBe('Spring')
      }),
    ))

  it('cards: a card caught in flight stops under the finger, the next shrinks back, and a gentle release returns it', () =>
    run(
      Effect.gen(function* () {
        const { app, at, lastSpring } = yield* openFluid()
        yield* app.pan('fluid-card', 'began', { x: 0, y: 0 })
        yield* app.pan('fluid-card', 'ended', { x: 60, y: 0 }, { x: 1500, y: 0 })
        yield* app.frame(60)
        const flying = at('fluid-card').x
        expect(flying).toBeGreaterThan(60)
        expect(flying).toBeLessThan(THROWN_TO)
        yield* app.pan('fluid-card', 'began', { x: 0, y: 0 })
        expect(lastSpring('fluid-card')!.state).toBe('stopped')
        expect(at('fluid-card').x).toBe(flying)
        expect(app.text('fluid-readout')).toBe('Caught in flight. It stopped under the finger.')
        expect(lastSpring('fluid-card-under')!.to.scale).toBe(0.94)
        yield* app.frame(500)
        expect(at('fluid-card').x).toBe(flying)
        expect(app.text('fluid-card')).toBe('Spring')
        yield* app.pan('fluid-card', 'ended', { x: -flying + 20, y: 0 }, { x: 0, y: 0 })
        expect(lastSpring('fluid-card')!.from.x).toBeCloseTo(20, 9)
        expect(lastSpring('fluid-card')!.to.x).toBe(0)
      }),
    ))

  it('flip: a sideways flick turns the card over at the turn\'s speed; a tap turns it back', () =>
    run(
      Effect.gen(function* () {
        const { app, at, lastSpring } = yield* openFluid('flip')
        expect(app.text('fluid-flip-face')).toBe('Front')
        yield* app.pan('fluid-flip', 'began', { x: 0, y: 0 })
        yield* app.pan('fluid-flip', 'changed', { x: -100, y: 0 })
        expect(at('fluid-flip').rotationY).toBeCloseTo(-60, 9)
        expect(at('fluid-flip').x).toBe(0)
        yield* app.pan('fluid-flip', 'ended', { x: -100, y: 0 }, { x: -800, y: 0 })
        const turn = lastSpring('fluid-flip')!
        expect(turn.to.rotationY).toBe(-180)
        expect(turn.velocity.rotationY).toBe(-480)
        expect(app.text('fluid-flip-face')).toBe('Back')
        expect(at('fluid-flip-face').rotationY).toBe(180)
        yield* app.frame(700)
        yield* app.press('fluid-flip')
        expect(lastSpring('fluid-flip')!.to.rotationY).toBe(0)
        expect(app.text('fluid-flip-face')).toBe('Front')
      }),
    ))

  it('flip: a slow half-turn falls back to the face it started on', () =>
    run(
      Effect.gen(function* () {
        const { app, lastSpring } = yield* openFluid('flip')
        yield* app.pan('fluid-flip', 'began', { x: 0, y: 0 })
        yield* app.pan('fluid-flip', 'ended', { x: 100, y: 0 }, { x: 50, y: 0 })
        expect(lastSpring('fluid-flip')!.to.rotationY).toBe(0)
        expect(app.text('fluid-readout')).toContain('turns back')
      }),
    ))

  it('sheet: a flick up from low lands on full, carrying the finger\'s velocity', () =>
    run(
      Effect.gen(function* () {
        const { app, at, lastSpring } = yield* openFluid('sheet')
        expect(at('fluid-sheet').y).toBe(SHEET_STOPS.low)
        yield* app.pan('fluid-sheet', 'began', { x: 0, y: 0 })
        yield* app.pan('fluid-sheet', 'changed', { x: 30, y: -100 })
        expect(at('fluid-sheet')).toMatchObject({ x: 0, y: SHEET_STOPS.low - 100 })
        yield* app.pan('fluid-sheet', 'ended', { x: 30, y: -100 }, { x: 0, y: -1500 })
        const spring = lastSpring('fluid-sheet')!
        expect(spring.to.y).toBe(SHEET_STOPS.full)
        expect(spring.velocity.y).toBe(-1500)
        expect(app.text('fluid-readout')).toBe(`Let go at -1,500 pt/s, would land at ${Math.round(project(260, -1500))}: full`)
        yield* app.frame(700)
        expect(app.text('fluid-sheet-stop')).toBe('Resting: full')
        expect(at('fluid-sheet').y).toBe(SHEET_STOPS.full)
      }),
    ))

  it('sheet: a slower flick stops at the middle; past either end it rubber-bands', () =>
    run(
      Effect.gen(function* () {
        const { app, at, lastSpring } = yield* openFluid('sheet')
        yield* app.pan('fluid-sheet', 'began', { x: 0, y: 0 })
        yield* app.pan('fluid-sheet', 'changed', { x: 0, y: 100 })
        expect(at('fluid-sheet').y).toBeCloseTo(SHEET_STOPS.low + rubberBand(100, 440), 9)
        expect(at('fluid-sheet').y).toBeLessThan(SHEET_STOPS.low + 50)
        yield* app.pan('fluid-sheet', 'changed', { x: 0, y: -500 })
        expect(at('fluid-sheet').y).toBeCloseTo(SHEET_STOPS.full + rubberBand(-140, 440), 9)
        yield* app.pan('fluid-sheet', 'ended', { x: 0, y: -60 }, { x: 0, y: -400 })
        expect(lastSpring('fluid-sheet')!.to.y).toBe(SHEET_STOPS.middle)
      }),
    ))
})
