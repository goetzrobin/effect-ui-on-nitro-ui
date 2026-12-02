/**
 * Two host additions the Chat screen needs: a list anchor (Nitro UI's
 * `setAnchorItemId`), and a long press that fires after half a second.
 */
import { UiSchema } from '@effect/ui'
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import * as Nitro from '../src/Nitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const Item = Schema.Struct({ id: Schema.String })

const Row = Nitro.component({
  name: 'AnchorRow',
  props: Schema.Struct({ item: Item, index: Schema.Number }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({ Nothing: {} }),
}).make({
  init: () => ({}),
  update: { Nothing: $ => $.model },
  view: h => h.view.children(h.text(h.props.item.id)),
})

const Message = UiSchema.TaggedEnum({
  Added: {},
  Followed: { isOn: Schema.Boolean },
  Refollowed: {},
  Held: {},
})

const Screen = Nitro.component({
  name: 'AnchorScreen',
  model: Schema.Struct({ count: Schema.Number, follow: Schema.Boolean, turn: Schema.Number, holds: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ count: 3, follow: true, turn: 0, holds: 0 }),
  update: {
    Added: $ => $.evolve({ count: n => n + 1 }),
    Followed: ($, { isOn }) => $.evolve({ follow: isOn }),
    Refollowed: $ => $.evolve({ turn: n => n + 1 }),
    Held: $ => $.evolve({ holds: n => n + 1 }),
  },
  view: (h, model) => {
    const items = Array.from({ length: model.count }, (_, index) => ({ id: `m${index}` }))
    return h.view.children(
      h.pressable.testId('bubble').on('longPress', Message.Held()).children(h.text(`Held ${model.holds}`)),
      h.list
        .testId('list')
        .rows({ items, key: item => item.id, row: Row })
        .set({ anchor: model.follow ? { id: items[items.length - 1]!.id, alignment: 1, turn: model.turn } : undefined }),
    )
  },
})

describe('the list anchor', () => {
  it('is sent after the snapshot that holds its row, and moves to the new last row', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Screen, {})
        const list = app.view('list')
        const calls = app.phone.log.filter(line => line.includes(`#${list.id} ListView.`))
        // The phone looks the row up in its snapshot, so the snapshot goes first.
        expect(calls.findIndex(line => line.includes('applySnapshot'))).toBeLessThan(
          calls.findIndex(line => line.includes('setAnchorItemId')),
        )
        expect(list.anchor).toBe('m2@1')
        app.root.send(Message.Added())
        yield* app.settle
        expect(list.anchor).toBe('m3@1')
      }),
    ))

  it('is not sent again while it is the same, and is sent again for a new turn after a drag', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Screen, {})
        const list = app.view('list')
        const sends = () => app.phone.log.filter(line => line.includes('setAnchorItemId')).length
        expect(sends()).toBe(1)
        app.root.send(Message.Held())
        yield* app.settle
        expect(sends()).toBe(1)
        // A drag clears the anchor on the phone. The same anchor again would not reach it.
        list.drag()
        expect(list.anchor).toBeUndefined()
        app.root.send(Message.Refollowed())
        yield* app.settle
        expect(list.anchor).toBe('m2@1')
        expect(sends()).toBe(2)
      }),
    ))

  it('is taken away when the screen stops following', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Screen, {})
        const list = app.view('list')
        app.root.send(Message.Followed({ isOn: false }))
        yield* app.settle
        expect(list.anchor).toBeUndefined()
        expect(app.phone.log).toContain(`#${list.id} ListView.setAnchorItemId(undefined, 0)`)
      }),
    ))
})

describe('long press', () => {
  it('fires once, from a half second long press recogniser', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Screen, {})
        const bubble = app.view('bubble')
        const hold = bubble.recognizers.find(each => each.kind === 'LongPress')
        expect((hold as { minimumPressDuration: number }).minimumPressDuration).toBe(0.5)
        app.phone.hold(bubble)
        yield* app.settle
        expect(app.text('bubble')).toBe('Held 1')
      }),
    ))
})
