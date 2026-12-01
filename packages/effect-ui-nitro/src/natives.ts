/**
 * The real `Natives`: Nitro UI's HybridObjects on the phone.
 *
 * Only for the app. Tests use `testing/FakeNitro.ts`. This file never runs
 * in Node: `nitro-core` needs the native runtime.
 *
 * `nitro-ui-renderer/hybrids` exports the views without loading React. The
 * list and the gesture recognisers are only exported from the package's
 * React entry, so they are made here with `NitroModules.getHybridClass`,
 * the call Nitro UI's generated code makes (`nitrogen/generated/shared/
 * javascript/ListView.cjs` and the others). Liquid Glass comes from
 * `nitro-ui-glass` the same way, when the app has it.
 */
import { NitroModules } from 'nitro-core'
import { Application, Label, ScrollView, ScrollViewContent } from 'nitro-ui-renderer/hybrids'

import type {
  NContainerView,
  NGlassView,
  NLabel,
  NKeyboard,
  NListView,
  NLongPressGestureRecognizer,
  NPanGestureRecognizer,
  NScrollView,
  NScrollViewContent,
  NTapGestureRecognizer,
  NTextInput,
  Natives,
} from './nitro/types.ts'

type Constructor<T, Args extends Array<unknown> = []> = { new (...args: Args): T; readonly prototype: object }

const hybridClass = <T, Args extends Array<unknown> = []>(name: string): Constructor<T, Args> =>
  NitroModules.getHybridClass(name as never) as unknown as Constructor<T, Args>

const optionalClass = <T>(name: string): Constructor<T> | undefined =>
  NitroModules.hasHybridClass(name) ? hybridClass<T>(name) : undefined

/** The parts of Nitro UI's `ViewController` the keyboard needs. */
export interface KeyboardController {
  readonly keyboardInset: number
  addOnKeyboardInsetChangedListener(listener: (inset: number) => void): { remove(): void }
}

const makeKeyboard = (controller: KeyboardController): NKeyboard => {
  const Keyboard = hybridClass<object>('renderer.Keyboard') as unknown as { dismiss(options?: object): Promise<void> }
  return {
    get inset() {
      return controller.keyboardInset
    },
    onInsetChanged: listener => controller.addOnKeyboardInsetChangedListener(listener),
    dismiss: () => {
      Keyboard.dismiss({ animated: true }).catch(() => {})
    },
  }
}

export const makeNatives = (controller?: KeyboardController): Natives => {
  const ListView = hybridClass<NListView, [(apply: () => void) => void]>('renderer.ListView')
  const Tap = hybridClass<NTapGestureRecognizer>('renderer.TapGestureRecognizer')
  const LongPress = hybridClass<NLongPressGestureRecognizer>('renderer.LongPressGestureRecognizer')
  const Pan = hybridClass<NPanGestureRecognizer>('renderer.PanGestureRecognizer')
  const Glass = optionalClass<NGlassView>('glass.NativeLiquidGlassView')
  const LiquidGlass = optionalClass<object>('glass.LiquidGlass') as unknown as { readonly isSupported: boolean } | undefined
  const Linking = optionalClass<object>('core.Linking') as unknown as { openURL(url: string): Promise<void> } | undefined
  return {
    createView: () => Application.createView() as unknown as NContainerView,
    createLabel: () => new Label() as unknown as NLabel,
    createTextInput: multiline => Application.createTextInput(multiline) as unknown as NTextInput,
    createScrollView: () => new ScrollView() as unknown as NScrollView,
    createScrollViewContent: () => new ScrollViewContent() as unknown as NScrollViewContent,
    createListView: queue => new ListView(queue),
    createGlassView: () => (Glass === undefined ? undefined : new Glass()),
    glassSupported: LiquidGlass?.isSupported ?? false,
    createTap: () => new Tap(),
    createLongPress: () => new LongPress(),
    createPan: () => new Pan(),
    layout: globalThis.nitroLayout,
    keyboard: controller === undefined ? undefined : makeKeyboard(controller),
    openURL: url => {
      if (Linking === undefined) console.error(`No Linking module to open ${url}`)
      else Linking.openURL(url).catch(() => console.error(`No app opened ${url}`))
    },
    now: () => performance.now(),
    requestAnimationFrame: callback => requestAnimationFrame(callback),
    cancelAnimationFrame: id => cancelAnimationFrame(id),
    queueMicrotask: callback => queueMicrotask(callback),
  }
}
