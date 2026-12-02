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
 * `nitro-ui-glass` the same way, when the app has it, and so do the
 * shader view from `nitro-shader-view`, the chat view from
 * `nitro-chat-view`, and sheets, context menus and the
 * camera view from `nitro-system`, and `nitro-fluid`'s Fluid module.
 *
 * A sheet is a Nitro UI `ViewController`: the host draws into its view, and
 * nitro-system's `SheetPresenter` presents it with UIKit's sheet. So the
 * sheet's content is part of the app's one Effect UI tree.
 */
import { NitroModules } from 'nitro-core'
import { Application, Label, ScrollView, ScrollViewContent, ViewController } from 'nitro-ui-renderer/hybrids'

import type {
  ListenerSubscription,
  NCameraView,
  NChatView,
  NContainerView,
  NContextMenuAction,
  NGlassView,
  NLabel,
  NKeyboard,
  NListView,
  NLongPressGestureRecognizer,
  NPanGestureRecognizer,
  NScrollView,
  NScrollViewContent,
  NShaderView,
  NSheet,
  NSheetOptions,
  NTapGestureRecognizer,
  NTextInput,
  NView,
  Natives,
} from './nitro/types.ts'
import type { FluidApi } from 'nitro-fluid/types'

type Constructor<T, Args extends Array<unknown> = []> = { new (...args: Args): T; readonly prototype: object }

const hybridClass = <T, Args extends Array<unknown> = []>(name: string): Constructor<T, Args> =>
  NitroModules.getHybridClass(name as never) as unknown as Constructor<T, Args>

const optionalClass = <T>(name: string): Constructor<T> | undefined =>
  NitroModules.hasHybridClass(name) ? hybridClass<T>(name) : undefined

/** nitro-system's SheetPresenter, from `nitro-system/src/specs/SheetPresenter.nitro.ts`. */
interface NSheetPresenter {
  present(controller: ViewController, options: NSheetOptions, onDismiss: () => void): void
  update(controller: ViewController, options: NSheetOptions): void
  dismiss(controller: ViewController, animated: boolean): void
}

/** nitro-system's ContextMenu, from `nitro-system/src/specs/ContextMenu.nitro.ts`. */
interface NContextMenu {
  attach(view: unknown, actions: Array<NContextMenuAction>, onSelect: (id: string) => void): ListenerSubscription
}

const makeSheet = (presenter: NSheetPresenter): NSheet => {
  const controller = new ViewController()
  controller.view.setBackgroundColor(0xffffffff)
  return {
    view: controller.view as unknown as NContainerView,
    present: (options, onDismiss) => presenter.present(controller, options, onDismiss),
    update: options => presenter.update(controller, options),
    dismiss: animated => presenter.dismiss(controller, animated),
    addOnSizeChangedListener: listener => controller.addOnSizeChangedListener(() => listener()),
  }
}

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
  const Fluid = optionalClass<FluidApi<NView>>('fluid.Fluid')
  const LiquidGlass = optionalClass<object>('glass.LiquidGlass') as unknown as { readonly isSupported: boolean } | undefined
  const Shader = optionalClass<NShaderView>('shader.ShaderView') as (Constructor<NShaderView> & { readonly isGpu: boolean }) | undefined
  const ChatView = optionalClass<NChatView>('chat.ChatView')
  const SheetPresenter = optionalClass<NSheetPresenter>('system.SheetPresenter')
  const ContextMenu = optionalClass<NContextMenu>('system.ContextMenu')
  const CameraView = optionalClass<NCameraView>('system.CameraView')
  // One of each is enough; made on first use.
  let presenter: NSheetPresenter | undefined
  let menus: NContextMenu | undefined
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
    createShaderView: () => (Shader === undefined ? undefined : new Shader()),
    shaderSupport: Shader === undefined ? 'none' : Shader.isGpu ? 'gpu' : 'plain',
    createChatView: () => (ChatView === undefined ? undefined : new ChatView()),
    createSheet: () => {
      if (SheetPresenter === undefined) return undefined
      presenter ??= new SheetPresenter()
      return makeSheet(presenter)
    },
    attachContextMenu: (view, actions, onSelect) => {
      if (ContextMenu === undefined) return undefined
      menus ??= new ContextMenu()
      return menus.attach(view, actions, onSelect)
    },
    createCameraView: () => (CameraView === undefined ? undefined : new CameraView()),
    createTap: () => new Tap(),
    createLongPress: () => new LongPress(),
    createPan: () => new Pan(),
    fluid: Fluid === undefined ? undefined : new Fluid(),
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
