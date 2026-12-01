/**
 * Shaders: the thinking indicator a chat would show while an answer is on
 * its way, and a panel of calm grain. Both are drawn by nitro-shader-view
 * on the native side's clock. The buttons change a uniform; the view stays.
 */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import { ShaderSupport, supportLine } from './breathing.ts'
import * as Look from './look.ts'
import { thinkingIndicator } from './thinking.ts'

export const ShadersMessage = UiSchema.TaggedEnum({
  PressedThinking: {},
  PickedGrain: { intensity: Schema.Number },
})

export const GRAIN = [
  { name: 'Faint', intensity: 0.35 },
  { name: 'Strong', intensity: 1 },
] as const

export const Shaders = Nitro.component({
  name: 'Shaders',
  props: Schema.Struct({ shaderSupport: ShaderSupport }),
  model: Schema.Struct({ isThinking: Schema.Boolean, grain: Schema.Number }),
  message: ShadersMessage,
}).make({
  init: () => ({ isThinking: true, grain: GRAIN[0].intensity }),
  update: {
    PressedThinking: $ => $.evolve({ isThinking: on => !on }),
    PickedGrain: ($, { intensity }) => $.evolve({ grain: intensity }),
  },
  view: (h, model) =>
    h.view.layout(Look.page).children(
      h.view.layout(Look.pad).children(
        h.text.style({ ...Look.label, fontWeight: 'medium' }).children('Thinking indicator'),
        h.view.layout({ height: 24, justifyContent: 'center' }).children(model.isThinking && thinkingIndicator(h)),
        Look.button(h, 'shaders-thinking', model.isThinking ? 'Answer arrived' : 'Ask again', ShadersMessage.PressedThinking()),
        Look.rule(h),
        h.text.style({ ...Look.label, fontWeight: 'medium' }).children('Grain'),
        h.shader
          .testId('shaders-grain')
          .layout({ height: 180 })
          .style({ cornerRadius: 12 })
          .set({ shader: 'noise', color: Look.INK, backdrop: Look.WASH, intensity: model.grain }),
        h.view.layout({ flexDirection: 'row', gap: 8 }).children(
          ...GRAIN.map(each =>
            Look.button(
              h,
              `shaders-grain-${each.name.toLowerCase()}`,
              each.name,
              ShadersMessage.PickedGrain({ intensity: each.intensity }),
              model.grain === each.intensity,
            ),
          ),
        ),
        h.text.testId('shaders-support').style(Look.small).children(supportLine(h.props.shaderSupport)),
      ),
    ),
})
