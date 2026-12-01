/**
 * The host's system elements on the fake phone: `h.sheet` (a second root,
 * drawn into a presented sheet), `.contextMenu(...)` and `h.camera`.
 */
import { UiSchema } from '@effect/ui'
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import * as Nitro from '../src/Nitro.ts'
import { fakeLayout } from '../src/testing/FakeLayout.ts'
import { makeFakePhone, tree } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const SheetMessage = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  Swiped: {},
  Added: {},
  Taller: {},
})

const SheetHost = Nitro.component({
  name: 'SheetHost',
  model: Schema.Struct({ isOpen: Schema.Boolean, count: Schema.Number, swipes: Schema.Number, tall: Schema.Boolean }),
  message: SheetMessage,
}).make({
  init: () => ({ isOpen: false, count: 0, swipes: 0, tall: false }),
  update: {
    Opened: $ => $.evolve({ isOpen: true }),
    Closed: $ => $.evolve({ isOpen: false }),
    Swiped: $ => $.evolve({ isOpen: false, swipes: n => n + 1 }),
    Added: $ => $.evolve({ count: n => n + 1 }),
    Taller: $ => $.evolve({ tall: true }),
  },
  view: (h, model) =>
    h.view.children(
      h.pressable.testId('open').on('press', SheetMessage.Opened()).children(h.text('Open')),
      h.text.testId('count').children(`Count ${model.count}. Swipes ${model.swipes}.`),
      model.isOpen &&
        h.sheet
          .testId('sheet')
          .set({ detents: model.tall ? ['medium', 'large'] : [300, 'medium'], grabber: true })
          .on('dismiss', SheetMessage.Swiped())
          .children(
            h.text.testId('sheet-title').children('In the sheet'),
            h.pressable.testId('sheet-add').on('press', SheetMessage.Added()).children(h.text('Add')),
            h.pressable.testId('sheet-taller').on('press', SheetMessage.Taller()).children(h.text('Taller')),
            h.pressable.testId('sheet-close').on('press', SheetMessage.Closed()).children(h.text('Close')),
          ),
    ),
})

describe('h.sheet', () => {
  it('presents a sheet with its heights and grabber, and draws its subtree into the sheet, not the screen', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(SheetHost, {})
        expect(app.phone.sheets).toHaveLength(0)
        yield* app.press('open')
        const sheet = app.sheet('sheet')
        expect(sheet.state).toBe('open')
        expect(sheet.presents).toBe(1)
        expect(sheet.options).toEqual({
          detents: [{ kind: 'height', height: 300 }, { kind: 'medium' }],
          grabberVisible: true,
          dismissible: true,
        })
        // The subtree is in the sheet's own view; the screen does not hold it.
        expect(tree(sheet.view)).toContain('Label "In the sheet"')
        expect(tree(app.phone.root)).not.toContain('In the sheet')
        expect(app.view('sheet').parent).toBeUndefined()
        // It is laid out on its own, at the sheet's height.
        const sheetNode = fakeLayout().node(sheet.view.layoutNodePtr)
        expect(sheetNode.parent).toBeUndefined()
        const solve = fakeLayout().solves.findLast(each => each.root === sheetNode)
        expect(solve).toMatchObject({ width: 390, height: 300 })
      }),
    ))

  it('a press inside the sheet is a Message to the same component', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(SheetHost, {})
        yield* app.press('open')
        yield* app.press('sheet-add')
        yield* app.press('sheet-add')
        expect(app.text('count')).toBe('Count 2. Swipes 0.')
      }),
    ))

  it('lays the sheet out again when it changes height', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(SheetHost, {})
        yield* app.press('open')
        const sheet = app.sheet('sheet')
        sheet.resize(600)
        yield* app.settle
        const solve = fakeLayout().solves.findLast(each => each.root === fakeLayout().node(sheet.view.layoutNodePtr))
        expect(solve).toMatchObject({ height: 600 })
      }),
    ))

  it('closing from the Model dismisses the sheet and unmounts its subtree', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(SheetHost, {})
        yield* app.press('open')
        const sheet = app.sheet('sheet')
        const add = app.view('sheet-add')
        yield* app.press('sheet-close')
        expect(sheet.state).toBe('closed')
        expect(sheet.dismissals).toBe(1)
        expect(app.has('sheet')).toBe(false)
        expect(app.has('sheet-title')).toBe(false)
        // Its views let go of their recognisers.
        expect(add.recognizers).toHaveLength(0)
        // Open again: a new sheet, presented once.
        yield* app.press('open')
        expect(app.sheet('sheet')).not.toBe(sheet)
        expect(app.sheet('sheet').presents).toBe(1)
      }),
    ))

  it('a swipe down sends dismiss; the host does not dismiss it a second time', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(SheetHost, {})
        yield* app.press('open')
        const sheet = app.sheet('sheet')
        yield* app.swipeSheetDown('sheet')
        expect(app.text('count')).toBe('Count 0. Swipes 1.')
        expect(app.has('sheet-title')).toBe(false)
        expect(sheet.dismissals).toBe(0)
        expect(app.phone.log.filter(line => line.includes('Sheet.dismiss'))).toEqual([])
      }),
    ))

  it('new heights for an open sheet are an update, not a second present', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(SheetHost, {})
        yield* app.press('open')
        yield* app.press('sheet-taller')
        const sheet = app.sheet('sheet')
        expect(sheet.presents).toBe(1)
        expect(sheet.options?.detents).toEqual([{ kind: 'medium' }, { kind: 'large' }])
      }),
    ))
})

const MenuMessage = UiSchema.TaggedEnum({
  Chose: { id: Schema.String },
  Toggled: {},
})

const MenuHost = Nitro.component({
  name: 'MenuHost',
  model: Schema.Struct({ chosen: Schema.String, isEditing: Schema.Boolean, isShown: Schema.Boolean }),
  message: MenuMessage,
}).make({
  init: () => ({ chosen: 'none', isEditing: false, isShown: true }),
  update: {
    Chose: ($, { id }) => (id === 'hide' ? $.evolve({ isShown: false }) : $.evolve({ chosen: id })),
    Toggled: $ => $.evolve({ isEditing: editing => !editing }),
  },
  view: (h, model) =>
    h.view.children(
      model.isShown &&
        h.view
          .testId('card')
          .contextMenu(
            model.isEditing
              ? []
              : [
                  { id: 'copy', title: 'Copy', systemImage: 'doc.on.doc' },
                  { id: 'delete', title: 'Delete', systemImage: 'trash', destructive: true },
                  { id: 'hide', title: 'Hide' },
                ],
          )
          .on('contextAction', ({ id }) => MenuMessage.Chose({ id }))
          .children(h.text('A card')),
      h.pressable.testId('edit').on('press', MenuMessage.Toggled()).children(h.text('Edit')),
      h.text.testId('chosen').children(model.chosen),
    ),
})

describe('.contextMenu(...)', () => {
  it('puts the actions on the view; picking one is a Message with its id', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(MenuHost, {})
        expect(app.view('card').menu?.actions).toEqual([
          { id: 'copy', title: 'Copy', systemImage: 'doc.on.doc', destructive: false },
          { id: 'delete', title: 'Delete', systemImage: 'trash', destructive: true },
          { id: 'hide', title: 'Hide', destructive: false },
        ])
        yield* app.chooseContextAction('card', 'delete')
        expect(app.text('chosen')).toBe('delete')
      }),
    ))

  it('an empty list takes the menu off, and a new list puts one back', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(MenuHost, {})
        const card = app.view('card')
        yield* app.press('edit')
        expect(card.menu).toBeUndefined()
        yield* app.press('edit')
        expect(card.menu?.actions.map(each => each.id)).toEqual(['copy', 'delete', 'hide'])
      }),
    ))

  it('a view that goes away takes its menu with it', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(MenuHost, {})
        const card = app.view('card')
        yield* app.chooseContextAction('card', 'hide')
        expect(app.has('card')).toBe(false)
        expect(card.menu).toBeUndefined()
      }),
    ))

  it('without nitro-system there is no menu, and nothing breaks', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(MenuHost, {}, { phone: makeFakePhone({ system: false }) })
        expect(app.view('card').menu).toBeUndefined()
        expect(app.text('card')).toBe('A card')
      }),
    ))
})

const CameraHost = Nitro.component({
  name: 'CameraHost',
  model: Schema.Struct({ front: Schema.Boolean }),
  message: UiSchema.TaggedEnum({ Flipped: {} }),
}).make({
  init: () => ({ front: false }),
  update: { Flipped: $ => $.evolve({ front: front => !front }) },
  view: (h, model) =>
    h.view.children(
      h.camera.testId('camera').layout({ height: 200 }).set({ cameraPosition: model.front ? 'front' : 'back' }),
      h.pressable.testId('flip').on('press', { _tag: 'Flipped' } as never).children(h.text('Flip')),
    ),
})

describe('h.camera', () => {
  it('is a camera preview view whose position follows the Model', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(CameraHost, {})
        expect(app.view('camera').kind).toBe('CameraView')
        expect(app.view('camera').position).toBe('back')
        yield* app.press('flip')
        expect(app.view('camera').position).toBe('front')
      }),
    ))

  it('is a plain view without nitro-system', () =>
    run(
      Effect.gen(function* () {
        const app = yield* NitroTest.mount(CameraHost, {}, { phone: makeFakePhone({ system: false }) })
        expect(app.view('camera').kind).toBe('View')
      }),
    ))
})
