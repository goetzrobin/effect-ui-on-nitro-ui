/**
 * Glass: a Liquid Glass panel (nitro-ui-glass) over stripes, so the effect
 * shows. On iOS 26 and later it is glass; elsewhere a plain view, and the
 * line under it says so. Drag the panel to see the stripes move under it.
 */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import * as Look from './look.ts'

export const GlassMessage = UiSchema.TaggedEnum({
  Panned: { state: Schema.String, y: Schema.Number },
  PressedEffect: {},
})

export const Glass = Nitro.component({
  name: 'Glass',
  props: Schema.Struct({ isSupported: Schema.Boolean }),
  /** `y` is where the panel is; `from` is where it was when the finger came down. */
  model: Schema.Struct({ y: Schema.Number, from: Schema.Number, isClear: Schema.Boolean }),
  message: GlassMessage,
}).make({
  init: () => ({ y: 0, from: 0, isClear: false }),
  update: {
    // A pan reports how far the finger moved since it came down, so add that
    // to where the panel was then. Using it alone sent the panel back to the
    // start on every new drag.
    Panned: ($, { state, y }) =>
      state === 'began'
        ? $.evolve({ from: () => $.model.y })
        : state === 'changed'
          ? $.evolve({ y: () => $.model.from + y })
          : $.model,
    PressedEffect: $ => $.evolve({ isClear: clear => !clear }),
  },
  view: (h, model) =>
    h.view.layout(Look.page).children(
      h.view.layout({ flex: 1 }).children(
        ...Array.from({ length: 14 }, (_, index) =>
          h.view.layout({ height: 40 }).style({ background: index % 2 === 0 ? Look.INK : Look.PAPER }),
        ),
        h.glass
          .testId('glass-panel')
          .layout({ position: 'absolute', left: 32, right: 32, top: 120, height: 140, alignItems: 'center', justifyContent: 'center' })
          .style({ cornerRadius: 28, translateY: model.y })
          .set({ glassEffect: model.isClear ? 'clear' : 'regular', interactive: true })
          .on('pan', ({ state, translationY }) => GlassMessage.Panned({ state, y: translationY }))
          .children(h.text.style({ ...Look.label, fontWeight: 'semibold' }).children('Drag me')),
      ),
      h.view.layout(Look.pad).children(
        h.text
          .testId('glass-support')
          .style(Look.small)
          .children(h.props.isSupported ? 'Liquid Glass is on.' : 'No Liquid Glass here: this is a plain view.'),
        Look.button(h, 'glass-effect', model.isClear ? 'Clear glass' : 'Regular glass', GlassMessage.PressedEffect()),
      ),
    ),
})
