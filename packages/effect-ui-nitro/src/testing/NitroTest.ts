/**
 * Mounts a component on the fake phone, for tests in Node:
 *
 *   const app = yield* NitroTest.mount(Counter, {})
 *   yield* app.press('counter-plus')
 *   expect(app.text('counter-count')).toBe('1')
 */
import type * as Component from '@effect/ui/Component'
import type * as Renderer from '@effect/ui/Renderer'
import * as Effect from 'effect/Effect'
import type * as Scope from 'effect/Scope'

import type * as Nitro from '../Nitro.ts'
import { type NitroHostHandle, mountEffect } from '../NitroHost.ts'
import type { Point } from '../nitro/types.ts'
import { type FakePhone, type FakePhoneOptions, type FakeSheet, type FakeView, makeFakePhone } from './FakeNitro.ts'

export interface Mounted<Model, Msg> {
  readonly phone: FakePhone
  readonly handle: NitroHostHandle
  readonly root: Renderer.Root<Model, Msg, any>
  /** Lets every queued draw, Command and Subscription step run. */
  readonly settle: Effect.Effect<void>
  readonly has: (id: string) => boolean
  /** The native view of the element with this testID. Throws if there is none. */
  readonly view: (id: string) => FakeView
  /** The words in the view with this testID. */
  readonly text: (id: string) => string
  /** A tap, or a finger down and up when the view listens for press in and out. */
  readonly press: (id: string) => Effect.Effect<void>
  readonly type: (id: string, text: string) => Effect.Effect<void>
  readonly pan: (id: string, phase: 'began' | 'changed' | 'ended', at: Point, speed?: Point) => Effect.Effect<void>
  /** The person picks `action` from the context menu of the view with this testID. */
  readonly chooseContextAction: (id: string, action: string) => Effect.Effect<void>
  /** The phone's sheet behind the `sheet` element with this testID. Throws if there is none. */
  readonly sheet: (id: string) => FakeSheet
  /** The person swipes the sheet with this testID away. */
  readonly swipeSheetDown: (id: string) => Effect.Effect<void>
  /** One frame on the fake clock, then a settle. */
  readonly frame: (ms?: number) => Effect.Effect<number>
}

const turn: Effect.Effect<void> = Effect.promise(() => new Promise<void>(resolve => setTimeout(resolve, 0)))

export const settle: Effect.Effect<void> = Effect.gen(function* () {
  for (let round = 0; round < 4; round++) yield* turn
})

export const mount = <Name extends string, Props, Model, Msg, Events, R>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, Nitro.Elements, any>,
  props: Props,
  options: FakePhoneOptions & { readonly phone?: FakePhone } = {},
): Effect.Effect<Mounted<Model, Msg>, never, Exclude<R, Nitro.Host> | Scope.Scope> =>
  Effect.gen(function* () {
    const phone = options.phone ?? makeFakePhone(options)
    let handle: NitroHostHandle | undefined
    const root = yield* mountEffect(component, props, {
      natives: phone,
      rootView: phone.root,
      onHost: made => {
        handle = made
      },
    })
    yield* settle
    const found = handle!
    const view = (id: string): FakeView => {
      const node = found.byTestId(id)
      if (node?.view === undefined) throw new Error(`No view with testID ${id}`)
      return node.view as FakeView
    }
    const sheetOf = (id: string): FakeSheet => {
      const target = view(id)
      const found = phone.sheets.find(each => each.view === target)
      if (found === undefined) throw new Error(`${id} is not a sheet`)
      return found
    }
    const act = <A>(run: () => A): Effect.Effect<A> => Effect.tap(Effect.sync(run), () => settle)
    const mounted: Mounted<Model, Msg> = {
      phone,
      handle: found,
      root: root as Renderer.Root<Model, Msg, any>,
      settle,
      has: id => found.byTestId(id) !== undefined,
      view,
      text: id => view(id).allText().join(''),
      press: id =>
        act(() => {
          const target = view(id)
          if (target.recognizers.some(each => each.kind === 'Tap')) phone.tap(target)
          else {
            phone.touch(target, 'down')
            phone.touch(target, 'up')
          }
        }),
      type: (id, text) => act(() => view(id).type(text)),
      pan: (id, phase, at, speed) => act(() => phone.pan(view(id), phase, at, speed)),
      chooseContextAction: (id, action) => act(() => phone.chooseContextAction(view(id), action)),
      sheet: id => sheetOf(id),
      swipeSheetDown: id => act(() => sheetOf(id).swipeDown()),
      frame: ms => act(() => phone.frame(ms)),
    }
    return mounted
  }) as any
