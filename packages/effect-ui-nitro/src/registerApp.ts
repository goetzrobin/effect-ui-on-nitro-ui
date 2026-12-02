/// <reference path="./globals.d.ts" />
/**
 * The app's entry, in place of Nitro UI's `registerApp` (which mounts a
 * React element):
 *
 *   // src/index.ts
 *   import { registerApp } from 'effect-ui-nitro/registerApp'
 *   registerApp(App, {}, AppServices)
 *
 * It does what Nitro UI's own does: loads the runtime globals, and for each
 * window the phone makes, a view controller with a white root view. Then it
 * mounts the Effect UI tree in that view, and lays the screen out again when
 * the view changes size (rotation, split view).
 */
import 'nitro-ui-runtime'

import type * as Component from '@effect/ui/Component'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Application, ViewController, Window } from 'nitro-ui-renderer/hybrids'

import { FrameBudget, type Options as FrameBudgetOptions } from './FrameBudget.ts'
import type * as Nitro from './Nitro.ts'
import { mountEffect, run } from './NitroHost.ts'
import { makeNatives } from './natives.ts'
import type { Natives } from './nitro/types.ts'

export type RegisterOptions = Readonly<{
  frameBudget?: FrameBudgetOptions
}>

export const registerApp = <Name extends string, Props, Model, Msg, Events, R, E>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, Nitro.Elements, any>,
  /** The root's props, or a function that makes them from the phone (to read `glassSupported`). */
  props: Props | ((natives: Natives) => Props),
  /** The app's services, built once per window. Given the phone, so they can use it. */
  services: (natives: Natives) => Layer.Layer<Exclude<R, Nitro.Host | FrameBudget>, E, never> = () =>
    Layer.empty as never,
  options: RegisterOptions = {},
): void => {
  Application.registerRoot(scene => {
    const controller = new ViewController()
    controller.view.setBackgroundColor(0xffffffff)
    const natives = makeNatives(controller)
    const main = Layer.effectDiscard(
      mountEffect(component, typeof props === 'function' ? (props as (natives: Natives) => Props)(natives) : props, {
        natives,
        rootView: controller.view as never,
        onHost: handle => {
          controller.addOnSizeChangedListener(() => handle.requestLayout())
        },
      }),
    ).pipe(
      Layer.provide(Layer.merge(services(natives), FrameBudget.layer(natives, options.frameBudget))),
      Layer.catchCause(cause => Layer.effectDiscard(Effect.logError('The app could not start', cause))),
    )
    run(main as Layer.Layer<never, never, never>)
    return new Window(scene, controller)
  })
}
