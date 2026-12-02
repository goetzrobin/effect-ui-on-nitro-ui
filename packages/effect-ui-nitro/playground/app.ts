/**
 * The playground: a menu of screens, each a question about the host.
 *
 * There is no navigation library here: the Model says which screen is open,
 * and Back goes to the menu. Leaving a screen unmounts it, which stops its
 * Subscriptions (a running frame budget build, the frame meter, search
 * results).
 */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import { Breathing, ShaderSupport } from './breathing.ts'
import { BreathingLibrary } from './breathingLibrary.ts'
import { Chat } from './chat/chat.ts'
import { NativeChat } from './chat/nativeChat.ts'
import { Counter } from './counter.ts'
import { Fluid } from './fluid.ts'
import { FrameBudgetScreen } from './frameBudget.ts'
import { Glass } from './glass.ts'
import { MoodMap } from './moodScreen.ts'
import * as Look from './look.ts'
import { NativeList } from './nativeList.ts'
import { Search } from './search.ts'
import { Shaders } from './shaders.ts'
import { System } from './system.ts'
import { Touch } from './touch.ts'
import { Tracking } from './tracking.ts'
import { Typing } from './typing.ts'

export const screens = [
  { screen: 'Chat', title: 'Chat', what: 'Replies streamed as markdown; speak a message or attach a file.' },
  { screen: 'NativeChat', title: 'Native chat', what: 'The same chat in one native view: list, keyboard and composer.' },
  { screen: 'Fluid', title: 'Fluid', what: 'Throw, flip and snap: springs that keep the finger\'s speed.' },
  { screen: 'BreathingLibrary', title: 'Breathing library', what: 'A card per pattern, each a live dot form; tap one to breathe.' },
  { screen: 'Breathing', title: 'Breathing', what: 'A shader orb that eases on its own; JavaScript acts once per phase.' },
  { screen: 'DotSphere', title: 'Dot sphere', what: 'Box or 4-7-8 on a turning sphere of dots, drawn on the GPU.' },
  { screen: 'Flower', title: 'Flower breathing', what: 'The physiological sigh: rings of dots that open and loosen.' },
  { screen: 'MoodMap', title: 'Mood map', what: 'Slide a field of feelings; one settles in the middle and changes shape.' },
  { screen: 'Tracking', title: 'Tracking', what: 'Follow the marked dots: JavaScript moves them every frame.' },
  { screen: 'System', title: 'System', what: 'Sheet, context menu, speech, a document and the camera.' },
  { screen: 'Counter', title: 'Counter', what: 'A number and three buttons.' },
  { screen: 'Typing', title: 'Typing', what: 'A text field the Model follows.' },
  { screen: 'NativeList', title: 'Native list', what: 'A feed of 2,000 posts; each cell is its own small tree.' },
  { screen: 'Touch', title: 'Touch', what: 'Press in and out, and a drag.' },
  { screen: 'FrameBudget', title: 'Frame budget', what: 'Big work split across frames, three ways.' },
  { screen: 'Search', title: 'Search', what: 'Notes searched off the main thread, or on it.' },
  { screen: 'Glass', title: 'Glass', what: 'Liquid Glass on iOS 26 and later.' },
  { screen: 'Shaders', title: 'Shaders', what: 'A thinking indicator and calm grain, drawn on the GPU.' },
] as const

const Screen = Schema.Literals(['Menu', ...screens.map(each => each.screen)])
type Screen = typeof Screen.Type

export const AppMessage = UiSchema.TaggedEnum({
  Opened: { screen: Screen },
  PressedBack: {},
})

export const AppProps = Schema.Struct({
  glassSupported: Schema.Boolean,
  /** Whether nitro-system's sheets are in the app (iOS). */
  hasSheets: Schema.Boolean,
  /** Whether nitro-system's context menus are in the app (iOS). Chat's messages use them. Default false. */
  hasContextMenus: Schema.optional(Schema.Boolean),
  /** Space at the top for the status bar. The playground does not read the phone's safe area. */
  topInset: Schema.Number,
  /** How this phone draws the `shader` element. */
  shaderSupport: ShaderSupport,
  /** Where the Tracking game's random rounds start. */
  seed: Schema.Number,
  /** Space at the bottom for the home indicator, under the Chat composer. 0 when left out. */
  bottomInset: Schema.optional(Schema.Number),
})

const titleOf = (screen: Screen): string => screens.find(each => each.screen === screen)?.title ?? 'Effect UI on Nitro'

export const App = Nitro.component({
  name: 'App',
  props: AppProps,
  model: Schema.Struct({ screen: Screen }),
  message: AppMessage,
}).make({
  init: () => ({ screen: 'Menu' as Screen }),
  update: {
    Opened: ($, { screen }) => $.evolve({ screen }),
    PressedBack: $ => $.evolve({ screen: 'Menu' }),
  },
  view: (h, model) => {
    const content = () => {
      switch (model.screen) {
        case 'Menu':
          return h.scrollView.testId('menu').children(
            ...screens.map(each =>
              h.pressable
                .testId(`menu-${each.screen}`)
                .layout({ paddingVertical: 14, paddingHorizontal: 16, gap: 2 })
                .pressedStyle({ background: Look.WASH })
                .on('press', AppMessage.Opened({ screen: each.screen }))
                .children(
                  h.text.style({ ...Look.label, fontWeight: 'medium' }).children(each.title),
                  h.text.style(Look.small).children(each.what),
                ),
            ),
          )
        case 'Counter':
          return Counter(h, {})
        case 'Typing':
          return Typing(h, {})
        case 'NativeList':
          return NativeList(h, {})
        case 'Touch':
          return Touch(h, {})
        case 'FrameBudget':
          return FrameBudgetScreen(h, {})
        case 'Search':
          return Search(h, {})
        case 'Glass':
          return Glass(h, { props: { isSupported: h.props.glassSupported } })
        case 'Shaders':
          return Shaders(h, { props: { shaderSupport: h.props.shaderSupport } })
        case 'Breathing':
          return Breathing(h, { props: { shaderSupport: h.props.shaderSupport } })
        case 'BreathingLibrary':
          return BreathingLibrary(h, { props: { shaderSupport: h.props.shaderSupport } })
        case 'DotSphere':
          return Breathing(h, {
            props: {
              shaderSupport: h.props.shaderSupport,
              form: 'sphere',
              caption:
                h.props.shaderSupport === 'gpu'
                  ? 'A few hundred dots, turned and shaded on the GPU. JavaScript sends one target per phase.'
                  : 'No GPU shaders here: the orb stands in for the sphere.',
            },
          })
        case 'Flower':
          return Breathing(h, {
            props: {
              shaderSupport: h.props.shaderSupport,
              form: 'bloom',
              patterns: ['sigh'],
              caption: 'In through the nose, a little more on top, then slowly out through the mouth. Four rounds.',
            },
          })
        case 'Tracking':
          return Tracking(h, { props: { seed: h.props.seed } })
        case 'System':
          return System(h, { props: { hasSheets: h.props.hasSheets } })
        case 'Fluid':
          return Fluid(h, {})
        case 'MoodMap':
          return MoodMap(h, {})
        case 'NativeChat':
          return NativeChat(h, {})
        case 'Chat':
          return Chat(h, {
            props: {
              bottomInset: h.props.bottomInset ?? 0,
              shaderSupport: h.props.shaderSupport,
              hasContextMenu: h.props.hasContextMenus ?? false,
            },
          })
      }
    }
    return h.view.layout({ flex: 1, paddingTop: h.props.topInset }).style({ background: Look.PAPER }).children(
      h.view
        .layout({ height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 12 })
        .children(
          model.screen !== 'Menu' &&
            h.pressable
              .testId('back')
              .layout({ paddingVertical: 6 })
              .pressedStyle({ opacity: 0.5 })
              .on('press', AppMessage.PressedBack())
              .children(h.text.style({ ...Look.label, color: Look.DIM }).children('Back')),
          h.text.testId('title').style({ fontSize: 20, fontWeight: 'semibold', color: Look.INK }).children(titleOf(model.screen)),
        ),
      Look.rule(h),
      h.view.layout({ flex: 1 }).children(content()),
    )
  },
})
