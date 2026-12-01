/**
 * The native list: each cell is its own Effect UI tree, drawn while the
 * phone waits, and given new props when the phone reuses the cell.
 */
import { UiSchema } from '@effect/ui'
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import * as Nitro from '../src/Nitro.ts'
import type { FakeView } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const Item = Schema.Struct({ id: Schema.String, title: Schema.String })
type Item = typeof Item.Type

const RowMessage = UiSchema.TaggedEnum({ PressedRow: {} })
const RowEvent = UiSchema.TaggedEnum({ Chose: { id: Schema.String } })

let rowViews = 0

const Row = Nitro.component({
  name: 'Row',
  props: Schema.Struct({ item: Item, index: Schema.Number }),
  model: Schema.Struct({}),
  message: RowMessage,
  events: RowEvent,
}).make({
  init: () => ({}),
  update: {
    PressedRow: $ => $.emit(RowEvent.Chose({ id: $.props.item.id })),
  },
  view: h => {
    rowViews++
    return h.pressable
      .testId(`row-${h.props.item.id}`)
      .on('press', RowMessage.PressedRow())
      .children(h.text(`${h.props.index + 1}. ${h.props.item.title}`))
  },
})

const ListMessage = UiSchema.TaggedEnum({
  Chose: { id: Schema.String },
  Renamed: { id: Schema.String, title: Schema.String },
})

const makeItems = (count: number): Array<Item> =>
  Array.from({ length: count }, (_, index) => ({ id: `i${index}`, title: `Item ${index}` }))

const Screen = Nitro.component({
  name: 'ListScreen',
  model: Schema.Struct({ items: Schema.Array(Item), chosen: Schema.String }),
  message: ListMessage,
}).make({
  init: () => ({ items: makeItems(40), chosen: '' }),
  update: {
    Chose: ($, { id }) => $.evolve({ chosen: id }),
    Renamed: ($, { id, title }) =>
      $.evolve({ items: items => items.map(item => (item.id === id ? { ...item, title } : item)) }),
  },
  view: (h, model) =>
    h.view.children(
      h.text.testId('chosen').children(`Chosen: ${model.chosen}`),
      h.list
        .testId('list')
        .rows({ items: model.items, key: item => item.id, row: Row, estimatedHeight: 44 })
        .on('rowEvent', event => (RowEvent.guards.Chose(event as never) ? ListMessage.Chose({ id: (event as { id: string }).id }) : undefined)),
    ),
})

const cellText = (list: FakeView) => list.visibleCells().map(cell => cell.allText().join(''))

describe('the native list', () => {
  it('sends one snapshot with a version per item, and draws the cells on screen', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Screen, {})
        const list = app.view('list')
        expect(list.snapshot).toHaveLength(40)
        expect(list.snapshot[0]).toEqual({ id: 'i0', type: 'row', version: 0 })
        expect(app.phone.log).toContain(`#${list.id} ListView.setEstimatedItemSize(44)`)
        expect(cellText(list)).toEqual(['1. Item 0', '2. Item 1', '3. Item 2', '4. Item 3', '5. Item 4', '6. Item 5'])
      }),
    ))

  it('a reused cell is drawn before the phone call returns, with new props and the same tree', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Screen, {})
        const list = app.view('list')
        const firstCell = list.visibleCells()[0]!
        const firstLabel = firstCell.children[0]
        // No settle: the phone needs the cells drawn when scrollTo returns.
        list.scrollTo(12)
        expect(cellText(list)).toEqual(['13. Item 12', '14. Item 13', '15. Item 14', '16. Item 15', '17. Item 16', '18. Item 17'])
        // Cell 0 now shows item 12: the same native views, new words.
        expect(list.visibleCells()).toContain(firstCell)
        expect(firstCell.children[0]).toBe(firstLabel)
        expect(app.handle.stats.cellRenders).toBe(12)
      }),
    ))

  it('a changed item gets a new version, and only its cell is drawn again', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Screen, {})
        const list = app.view('list')
        const before = rowViews
        app.root.send(ListMessage.Renamed({ id: 'i2', title: 'Renamed' }))
        yield* app.settle
        expect(list.snapshot[2]).toEqual({ id: 'i2', type: 'row', version: 1 })
        expect(list.snapshot[3]!.version).toBe(0)
        expect(cellText(list)[2]).toBe('3. Renamed')
        expect(rowViews - before).toBe(1)
      }),
    ))

  it("a row's event reaches the list's handler and the screen's Model", () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Screen, {})
        yield* app.press('row-i3')
        expect(app.text('chosen')).toBe('Chosen: i3')
      }),
    ))

  it('closing the screen lets go of the list and every cell tree', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { app, list } = yield* Effect.scoped(
          Effect.gen(function* () {
            const mounted = yield* NitroTest.mount(Screen, {})
            return { app: mounted, list: mounted.view('list') }
          }),
        )
        yield* NitroTest.settle
        expect(app.phone.log).toContain(`#${list.id} ListView.clearDataSource()`)
        expect(app.phone.recognizers.every(each => each.disposed)).toBe(true)
      }) as Effect.Effect<void>,
    ))
})
