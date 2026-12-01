/**
 * Effect UI components mounted on the fake phone: Messages from presses and
 * typing reach `update`, and the new view reaches the native views.
 */
import { UiSchema } from '@effect/ui'
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import * as Nitro from '../src/Nitro.ts'
import { fakeLayout } from '../src/testing/FakeLayout.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const Message = UiSchema.TaggedEnum({
  PressedPlus: {},
  ChangedName: { text: Schema.String },
  PressedToggle: {},
})

const Counter = Nitro.component({
  name: 'Counter',
  model: Schema.Struct({ count: Schema.Number, name: Schema.String, isShown: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ count: 0, name: '', isShown: true }),
  update: {
    PressedPlus: $ => $.evolve({ count: n => n + 1 }),
    ChangedName: ($, { text }) => $.evolve({ name: text.slice(0, 5) }),
    PressedToggle: $ => $.evolve({ isShown: shown => !shown }),
  },
  view: (h, model) =>
    h.view.layout({ padding: 16, gap: 8 }).children(
      h.text.testId('count').style({ fontSize: 34 }).children(String(model.count)),
      h.pressable.testId('plus').pressedStyle({ opacity: 0.5 }).on('press', Message.PressedPlus()).children(h.text('Plus')),
      h.textInput.testId('name').value(model.name).on('changeText', ({ text }) => Message.ChangedName({ text })),
      h.text.testId('hello').children(`Hello ${model.name}`),
      h.pressable.testId('toggle').on('press', Message.PressedToggle()).children(h.text('Toggle')),
      model.isShown && h.pressable.testId('extra').on('press', Message.PressedPlus()).children(h.text('Extra')),
    ),
})

describe('a component on the fake phone', () => {
  it('draws the first view, laid out at the screen size', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Counter, {})
        expect(app.text('count')).toBe('0')
        expect(app.view('count').fontSize).toBe(34)
        expect(app.phone.root.allText()).toEqual(['0', 'Plus', 'Hello ', 'Toggle', 'Extra'])
        expect(fakeLayout().solves.at(-1)).toMatchObject({ width: 390, height: 844 })
      }),
    ))

  it('a press sends a Message, and the label shows the new count', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Counter, {})
        yield* app.press('plus')
        yield* app.press('plus')
        expect(app.text('count')).toBe('2')
        expect(app.root.model()?.count).toBe(2)
      }),
    ))

  it('typing: the Model keeps five letters and the field is put back to them', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Counter, {})
        yield* app.type('name', 'Sam')
        expect(app.text('hello')).toBe('Hello Sam')
        yield* app.type('name', 'Samantha')
        expect(app.text('hello')).toBe('Hello Saman')
        expect(app.view('name').text).toBe('Saman')
      }),
    ))

  it('a view taken away is gone from the phone and its recogniser is let go', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(Counter, {})
        const extra = app.view('extra')
        const tap = extra.recognizers[0]!
        yield* app.press('toggle')
        expect(app.has('extra')).toBe(false)
        expect(extra.parent).toBeUndefined()
        expect(tap.disposed).toBe(true)
        yield* app.press('toggle')
        expect(app.view('extra')).not.toBe(extra)
      }),
    ))
})
