/**
 * The playground app on the fake phone, screen by screen: what a person
 * holding the phone should see, checked in Node.
 */
import { Effect, Layer, type Scope } from 'effect'
import { NoteSearch } from 'nitro-note-index/effect'
import { FakeNoteIndex, TestClock } from 'nitro-note-index/testing'
import { describe, expect, it } from 'vitest'

import { App } from '../playground/app.ts'
import { computeHeavyRow, computeRow, ROWS, SHOWN } from '../playground/frameBudget.ts'
import { LIST_SIZE } from '../playground/nativeList.ts'
import { LETTER_MS, NOTE_COUNT, SearchCommands, SearchEngines, SENTENCE } from '../playground/search.ts'
import { FrameBudget } from '../src/FrameBudget.ts'
import { fakeLayout, type FakeLayoutNode } from '../src/testing/FakeLayout.ts'
import { type FakePhone, makeFakePhone } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

/** Builds the layer for the life of the test, not just the call it wraps. */
const provideForTest =
  <ROut, RIn>(layer: Layer.Layer<ROut, never, RIn>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, ROut> | RIn | Scope.Scope> =>
    Effect.flatMap(Layer.build(layer), context => Effect.provideContext(effect, context as never)) as never

const start = (phone: FakePhone = makeFakePhone()) =>
  Effect.gen(function* () {
    // Each search has its own clock, so a test sees which one did the work.
    const swift = { clock: new TestClock(), fake: undefined as unknown as FakeNoteIndex }
    swift.fake = new FakeNoteIndex({ clock: swift.clock })
    const js = { clock: new TestClock() }
    const engines = SearchEngines.layer({
      swift: NoteSearch.layer(() => swift.fake),
      js: NoteSearch.mainThread({ clock: js.clock, now: () => js.clock.now }),
    })
    const services = Layer.mergeAll(FrameBudget.layer(phone, { budgetMs: 6 }), SearchCommands.pipe(Layer.provideMerge(engines)))
    const context = yield* Layer.build(services)
    const app = yield* NitroTest.mount(App, { glassSupported: false, topInset: 0, shaderSupport: 'gpu', seed: 1 }, { phone }).pipe(
      Effect.provideContext(context as never),
    )
    return { app, phone, swift, js }
  })

const open = (app: { press: (id: string) => Effect.Effect<void> }, screen: string) => app.press(`menu-${screen}`)

describe('the playground', () => {
  it('menu: every screen is listed; one opens, and Back returns', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start()
        for (const screen of ['Counter', 'Typing', 'NativeList', 'Touch', 'FrameBudget', 'Search', 'Glass', 'Shaders', 'Breathing', 'Tracking']) {
          expect(app.has(`menu-${screen}`)).toBe(true)
        }
        yield* open(app, 'Counter')
        expect(app.text('title')).toBe('Counter')
        yield* app.press('counter-plus')
        yield* app.press('counter-plus')
        yield* app.press('counter-minus')
        expect(app.text('counter-count')).toBe('1')
        yield* app.press('back')
        expect(app.has('counter-count')).toBe(false)
        expect(app.has('menu-Counter')).toBe(true)
      }),
    ))

  it('typing: the echo follows the field, the limit cuts the field, Clear empties it', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start()
        yield* open(app, 'Typing')
        yield* app.type('typing-field', 'hello')
        expect(app.text('typing-echo')).toBe('hello')
        expect(app.text('typing-count')).toContain('5 of 40 letters')
        yield* app.type('typing-field', 'x'.repeat(50))
        expect(app.view('typing-field').text).toHaveLength(40)
        yield* app.press('typing-clear')
        expect(app.view('typing-field').text).toBe('')
      }),
    ))

  /**
   * A row's height from the layout values its tree gave the (fake) engine:
   * a fixed height where one is set, else padding plus children, stacked in
   * a column (with the gap) or side by side in a row.
   */
  const laidOutHeight = (node: FakeLayoutNode): number => {
    const at = (key: string) => Number(node.values[key]?.[0] ?? 0)
    if (node.values['Height'] !== undefined) return at('Height')
    const outer = node.children.map(child => {
      const margin = (key: string) => Number(child.values[key]?.[0] ?? 0)
      return laidOutHeight(child) + margin('Margin:2') + margin('Margin:3')
    })
    const isRow = node.values['FlexDirection']?.[0] === 1
    const content = isRow
      ? Math.max(0, ...outer)
      : outer.reduce((sum, each) => sum + each, 0) + at('RowGap') * Math.max(0, outer.length - 1)
    return at('Padding:2') + content + at('Padding:3')
  }

  it('native list: 2,000 posts in one snapshot, each row as tall as the list was told', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start()
        yield* open(app, 'NativeList')
        const list = app.view('list')
        expect(list.snapshot).toHaveLength(LIST_SIZE)
        const cells = list.visibleCells()
        const told = cells.map((_, index) => list.snapshot[index]!.height)
        const drawn = cells.map(cell => laidOutHeight(fakeLayout().node(cell.children[0]!.layoutNodePtr)))
        expect(drawn).toEqual(told)
        expect(new Set(told).size).toBeGreaterThan(2)
        // Further down too, after the cells are reused.
        list.scrollTo(700)
        const later = list.visibleCells().map(cell => laidOutHeight(fakeLayout().node(cell.children[0]!.layoutNodePtr)))
        expect(later).toEqual(list.visibleCells().map((_, index) => list.snapshot[700 + index]!.height))
        yield* app.press('list-add')
        expect(list.snapshot).toHaveLength(LIST_SIZE + 100)
      }),
    ))

  it('native list: Like is a tap; it toggles the count, and only that row is drawn again', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start()
        yield* open(app, 'NativeList')
        const list = app.view('list')
        const like = app.view('post-p2-like')
        expect(like.recognizers.map(each => each.kind)).toEqual(['Tap'])
        const before = app.text('post-p2-like')
        const likes = Number(before.split(' ')[1])
        expect(before).toBe(`Like ${likes}`)
        const draws = app.handle.stats.cellRenders
        yield* app.press('post-p2-like')
        expect(app.text('post-p2-like')).toBe(`Liked ${likes + 1}`)
        expect(app.handle.stats.cellRenders).toBe(draws + 1)
        expect(list.snapshot.filter(item => item.version > 0).map(item => item.id)).toEqual(['p2'])
        yield* app.press('post-p2-like')
        expect(app.text('post-p2-like')).toBe(`Like ${likes}`)
        expect(app.handle.stats.cellRenders).toBe(draws + 2)
        expect(app.text('post-p1-like')).toMatch(/^Like \d+$/)
      }),
    ))

  it('touch: Down while the finger rests, and a press when it lifts', () =>
    run(
      Effect.gen(function* () {
        const { app, phone } = yield* start()
        yield* open(app, 'Touch')
        const pad = app.view('touch-pad')
        phone.touch(pad, 'down')
        yield* app.settle
        expect(app.text('touch-pad-state')).toBe('Down')
        phone.touch(pad, 'up')
        yield* app.settle
        expect(app.text('touch-pad-state')).toBe('Up')
        expect(app.text('touch-presses')).toBe('Presses: 1')
      }),
    ))

  it('touch, Direct (the default): the tile follows with no Message per step, one on release, and springs back', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start()
        yield* open(app, 'Touch')
        const tile = app.view('touch-tile')
        const before = app.handle.stats.dispatched
        yield* app.pan('touch-tile', 'began', { x: 0, y: 0 })
        yield* app.pan('touch-tile', 'changed', { x: 40, y: -10 })
        yield* app.pan('touch-tile', 'changed', { x: 50, y: -12 })
        expect(app.handle.stats.dispatched).toBe(before)
        expect(tile.translation).toEqual({ x: 50, y: -12, z: 0 })
        expect(app.text('touch-pan')).toBe('Drags: 0. Last let go at 0, 0')
        yield* app.pan('touch-tile', 'ended', { x: 60, y: 0 })
        expect(app.handle.stats.dispatched).toBe(before + 1)
        expect(app.text('touch-pan')).toBe('Drags: 1. Last let go at 60, 0')
        expect(tile.springs).toHaveLength(1)
        expect(tile.translation).toEqual({ x: 0, y: 0, z: 0 })
      }),
    ))

  it('touch, Through Effect UI: each step is a Message that moves the tile at once; the release springs back', () =>
    run(
      Effect.gen(function* () {
        const { app, phone } = yield* start()
        yield* open(app, 'Touch')
        yield* app.press('touch-effect')
        const tile = app.view('touch-tile')
        yield* app.pan('touch-tile', 'began', { x: 0, y: 0 })
        yield* app.pan('touch-tile', 'changed', { x: 40, y: -10 })
        expect(app.text('touch-pan')).toBe('Tile at 40, -10. Pan steps: 2')
        expect(phone.log).toContain(`#${tile.id} View.setTranslation(40, -10, 0)`)
        expect(tile.springs).toHaveLength(0)
        yield* app.pan('touch-tile', 'ended', { x: 60, y: 0 })
        expect(app.text('touch-pan')).toBe('Tile at 0, 0. Pan steps: 3')
        expect(tile.springs).toHaveLength(1)
        expect(phone.log).toContain(`#${tile.id} View.setTranslation(0, 0, 0) in spring`)
        expect(tile.translation).toEqual({ x: 0, y: 0, z: 0 })
      }),
    ))

  // Each call to the fake clock moves it 1 ms: a row costs about 3 ms, so 2 rows fit a 6 ms budget.
  const budgetPhone = () => makeFakePhone({ msPerNow: 1 })
  const dotMoves = (phone: FakePhone, dot: { id: number }) =>
    phone.log.filter(line => line.startsWith(`#${dot.id} View.setTranslation(`)).length

  it('frame budget: 5,000 Heavy rows by default; the choices change what Build builds', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start(budgetPhone())
        yield* open(app, 'FrameBudget')
        expect(app.text('fb-build')).toBe('Build 5,000 rows')
        yield* app.press('fb-none')
        yield* app.press('fb-size-400')
        yield* app.press('fb-light')
        yield* app.press('fb-build')
        expect(app.text('fb-meter')).toContain('Rows: 400.')
        const lightRows = app.text('fb-rows')
        expect(lightRows).toContain(computeRow(399))
        yield* app.press('fb-heavy')
        yield* app.press('fb-build')
        expect(app.text('fb-rows')).toContain(computeHeavyRow(399))
        expect(computeHeavyRow(399)).not.toBe(computeRow(399))
      }),
    ))

  it('frame budget: 50,000 rows are counted, but only the newest 50 are drawn', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start(budgetPhone())
        yield* open(app, 'FrameBudget')
        yield* app.press('fb-none')
        yield* app.press('fb-size-50000')
        yield* app.press('fb-light')
        yield* app.press('fb-build')
        expect(app.text('fb-meter')).toContain('Rows: 50000.')
        const labels = app.view('fb-rows').allText()
        expect(labels).toHaveLength(SHOWN + 1)
        expect(labels[0]).toBe('49,950 earlier rows not drawn. The newest 50:')
        expect(labels.at(-1)).toBe(computeRow(49_999))
      }),
    ), 30_000)

  it('frame budget, progressive: rows arrive a chunk per frame, the dot moves every frame; Stop keeps what arrived', () =>
    run(
      Effect.gen(function* () {
        const { app, phone } = yield* start(budgetPhone())
        yield* open(app, 'FrameBudget')
        const dot = app.view('fb-dot')
        yield* app.press('fb-build')
        expect(app.text('fb-meter')).toContain('Rows: 2.')
        const moves = dotMoves(phone, dot)
        yield* app.frame()
        expect(dotMoves(phone, dot)).toBe(moves + 1)
        yield* app.frame()
        expect(dotMoves(phone, dot)).toBe(moves + 2)
        expect(app.text('fb-meter')).toContain('Rows: 6.')
        expect(app.text('fb-meter')).toMatch(/Compute: [1-9]\d* ms\./)
        yield* app.press('fb-stop')
        yield* app.frame()
        expect(app.text('fb-meter')).toContain('Rows: 6.')
        expect(app.text('fb-status')).toBe('Stopped after 6 rows.')
      }),
    ))

  it('frame budget, atomic: no rows until the end; Stop before the end applies none', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start(budgetPhone())
        yield* open(app, 'FrameBudget')
        yield* app.press('fb-atomic')
        yield* app.press('fb-size-400')
        yield* app.press('fb-build')
        for (let frame = 0; frame < 5; frame++) yield* app.frame()
        expect(app.text('fb-meter')).toContain('Rows: 0.')
        yield* app.press('fb-stop')
        for (let frame = 0; frame < 5; frame++) yield* app.frame()
        expect(app.text('fb-meter')).toContain('Rows: 0.')
        expect(app.text('fb-status')).toBe('Stopped. Nothing applied.')
        // Built to the end, everything comes at once.
        yield* app.press('fb-build')
        let frames = 0
        while (!app.text('fb-status').startsWith('Done') && frames < 400) {
          yield* app.frame()
          frames++
        }
        expect(app.text('fb-meter')).toContain(`Rows: ${ROWS}.`)
        expect(app.text('fb-status')).toMatch(/^Done: 200 chunks over 199 frames/)
      }),
    ))

  it('frame budget, no chunking: everything in one turn; no frame comes, so the dot does not move', () =>
    run(
      Effect.gen(function* () {
        const { app, phone } = yield* start(budgetPhone())
        yield* open(app, 'FrameBudget')
        const dot = app.view('fb-dot')
        yield* app.press('fb-none')
        yield* app.press('fb-size-400')
        yield* app.frame()
        const moves = dotMoves(phone, dot)
        const waiting = phone.pendingFrames()
        yield* app.press('fb-build')
        expect(app.text('fb-meter')).toContain(`Rows: ${ROWS}.`)
        expect(app.text('fb-status')).toMatch(/^Done: 1 chunks over 0 frames/)
        expect(dotMoves(phone, dot)).toBe(moves)
        // The dot's request for a frame was still waiting the whole time.
        expect(phone.pendingFrames()).toBe(waiting)
        yield* app.frame()
        expect(dotMoves(phone, dot)).toBe(moves + 1)
      }),
    ))

  it('frame budget: the meter counts a frame that came late', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start()
        yield* open(app, 'FrameBudget')
        for (let frame = 0; frame < 20; frame++) yield* app.frame(16)
        yield* app.frame(80)
        for (let frame = 0; frame < 20; frame++) yield* app.frame(16)
        expect(app.text('fb-meter')).toContain('Late frames: 1.')
        expect(app.text('fb-meter')).toContain('Longest frame so far: 80 ms.')
      }),
    ))

  /** Opens Search and lets the Swift side build its 20,000 notes. */
  const openSearch = (phone?: FakePhone) =>
    Effect.gen(function* () {
      const started = yield* start(phone)
      yield* open(started.app, 'Search')
      started.swift.clock.advance(0)
      yield* started.app.settle
      return started
    })

  const resultIds = (app: { view: (id: string) => { snapshot: ReadonlyArray<{ id: string }> } }) =>
    app.view('search-results').snapshot.map(item => item.id)

  it('search: notes load, typing sends the query, results come back off the main thread and fill the list', () =>
    run(
      Effect.gen(function* () {
        const { app, swift } = yield* openSearch()
        expect(app.text('search-readout')).toBe(`${NOTE_COUNT} notes loaded.`)
        yield* app.type('search-field', 'gar')
        yield* app.type('search-field', 'garden')
        swift.clock.advance(100)
        yield* app.settle
        expect(app.text('search-readout')).toMatch(/^\d+ matches\. Searched in [\d.]+ ms, off the main thread\.$/)
        const list = app.view('search-results')
        expect(list.snapshot.length).toBeGreaterThan(0)
        expect(list.visibleCells()[0]!.allText().join('').toLowerCase()).toContain('garden')
        // Leaving the screen stops listening to the index.
        yield* app.press('back')
        expect(swift.fake.listenerCount).toBe(0)
      }),
    ))

  it('search, the switch: JS answers on its own clock and says so; the Swift index stops listening', () =>
    run(
      Effect.gen(function* () {
        const { app, swift, js } = yield* openSearch()
        expect(swift.fake.listenerCount).toBe(1)
        yield* app.press('search-js')
        expect(swift.fake.listenerCount).toBe(0)
        expect(app.text('search-readout')).toBe(`${NOTE_COUNT} notes loaded.`)
        const started = swift.fake.stats.searchesStarted
        yield* app.type('search-field', 'garden')
        swift.clock.advance(100)
        yield* app.settle
        expect(swift.fake.stats.searchesStarted).toBe(started)
        expect(app.text('search-readout')).toBe('Searching')
        js.clock.advance(39)
        yield* app.settle
        expect(app.text('search-readout')).toBe('Searching')
        js.clock.advance(1)
        yield* app.settle
        expect(app.text('search-readout')).toMatch(/^\d+ matches\. Searched in [\d.]+ ms, on the main thread\.$/)
        // And back: the text the field shows is searched by Swift again.
        yield* app.press('search-swift')
        // The Swift index is built again first, then gets the text.
        swift.clock.advance(0)
        yield* app.settle
        swift.clock.advance(100)
        yield* app.settle
        expect(swift.fake.stats.searchesStarted).toBeGreaterThan(started)
        expect(app.text('search-readout')).toMatch(/off the main thread\.$/)
      }),
    ))

  it('search: JS on main finds the same notes, in the same order, as the Swift fake', () =>
    run(
      Effect.gen(function* () {
        const { app, swift, js } = yield* openSearch()
        yield* app.type('search-field', 'recovery plan')
        swift.clock.advance(100)
        yield* app.settle
        const fromSwift = resultIds(app)
        const readout = app.text('search-readout').split('.')[0]
        expect(fromSwift.length).toBeGreaterThan(10)
        yield* app.press('search-js')
        js.clock.advance(40)
        yield* app.settle
        expect(resultIds(app)).toEqual(fromSwift)
        expect(app.text('search-readout').split('.')[0]).toBe(readout)
      }),
    ))

  it('search: the note count reloads the active implementation, and its answers grow with it', () =>
    run(
      Effect.gen(function* () {
        const { app, js } = yield* openSearch()
        yield* app.press('search-js')
        yield* app.type('search-field', 'garden')
        js.clock.advance(40)
        yield* app.settle
        const small = Number(app.text('search-readout').split(' ')[0])
        expect(small).toBeGreaterThan(0)
        yield* app.press('search-count-200000')
        yield* app.settle
        js.clock.advance(40)
        yield* app.settle
        const big = Number(app.text('search-readout').split(' ')[0])
        expect(big).toBeGreaterThan(small * 5)
        yield* app.type('search-field', '')
        expect(app.text('search-readout')).toBe('200000 notes loaded.')
      }),
    ), 30_000)

  it('search, Type for me: one letter every 100 ms, then a pause, then the field clears and it stops', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* openSearch()
        const field = () => app.view('search-field').text
        yield* app.press('search-type')
        expect(app.text('search-type')).toBe('Stop typing')
        const seen = [field()]
        for (let step = 1; step < SENTENCE.length; step++) {
          yield* app.frame(LETTER_MS / 2)
          expect(field()).toBe(seen.at(-1))
          yield* app.frame(LETTER_MS / 2)
          seen.push(field())
        }
        expect(seen).toEqual([...SENTENCE].map((_, index) => SENTENCE.slice(0, index + 1)))
        for (let frame = 0; frame < 80; frame++) yield* app.frame(16)
        expect(field()).toBe('')
        expect(app.text('search-type')).toBe('Type for me')
        for (let frame = 0; frame < 20; frame++) yield* app.frame(LETTER_MS)
        expect(field()).toBe('')
      }),
    ))

  it('search, Type for me: pressing again stops where it is', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* openSearch()
        yield* app.press('search-type')
        yield* app.frame(LETTER_MS)
        yield* app.frame(LETTER_MS)
        yield* app.press('search-type')
        for (let frame = 0; frame < 20; frame++) yield* app.frame(LETTER_MS)
        expect(app.view('search-field').text).toBe(SENTENCE.slice(0, 3))
        expect(app.text('search-type')).toBe('Type for me')
      }),
    ))

  it('search: the meter counts a stall, and Reset starts it from zero', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* openSearch()
        for (let frame = 0; frame < 20; frame++) yield* app.frame(16)
        yield* app.frame(120)
        for (let frame = 0; frame < 20; frame++) yield* app.frame(16)
        expect(app.text('search-meter')).toBe('Late frames: 1. Longest stall: 120 ms.')
        yield* app.press('search-meter-reset')
        expect(app.text('search-meter')).toBe('Late frames: 0. Longest stall: 0 ms.')
        for (let frame = 0; frame < 20; frame++) yield* app.frame(16)
        expect(app.text('search-meter')).toBe('Late frames: 0. Longest stall: 16 ms.')
      }),
    ))

  it('search: the dot moves on every frame with no Message and no draw', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* openSearch()
        const dot = app.view('search-dot')
        const dispatched = app.handle.stats.dispatched
        const xs: Array<number> = []
        for (let frame = 0; frame < 5; frame++) {
          yield* app.frame(16)
          xs.push(dot.translation.x)
        }
        expect(new Set(xs).size).toBe(5)
        expect(app.handle.stats.dispatched).toBe(dispatched)
        // Gone with the screen: no frame is asked for after Back, beyond the menu's own.
        yield* app.press('back')
        yield* app.frame(16)
        expect(app.phone.pendingFrames()).toBe(0)
      }),
    ))

  it('glass: a plain view stands in, and says so, where there is no Liquid Glass', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start(makeFakePhone({ glass: false }))
        yield* open(app, 'Glass')
        expect(app.view('glass-panel').kind).toBe('View')
        expect(app.text('glass-support')).toBe('No Liquid Glass here: this is a plain view.')
        yield* app.press('glass-effect')
        expect(app.text('glass-effect')).toBe('Clear glass')
      }),
    ))

  it('glass: a second drag carries on from where the panel was left', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* start(makeFakePhone({ glass: false }))
        yield* open(app, 'Glass')
        const panel = app.view('glass-panel')
        yield* app.pan('glass-panel', 'began', { x: 0, y: 0 })
        yield* app.pan('glass-panel', 'changed', { x: 0, y: 80 })
        yield* app.pan('glass-panel', 'ended', { x: 0, y: 80 })
        expect(panel.translation.y).toBe(80)
        // The finger comes down again: the panel stays put, then moves with it.
        yield* app.pan('glass-panel', 'began', { x: 0, y: 0 })
        expect(panel.translation.y).toBe(80)
        yield* app.pan('glass-panel', 'changed', { x: 0, y: 30 })
        expect(panel.translation.y).toBe(110)
        yield* app.pan('glass-panel', 'ended', { x: 0, y: 30 })
        expect(panel.translation.y).toBe(110)
      }),
    ))
})

void provideForTest
