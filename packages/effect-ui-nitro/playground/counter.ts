/** Counter: a number and three buttons. Each press is one Message and one draw. */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import * as Look from './look.ts'

export const CounterMessage = UiSchema.TaggedEnum({
  PressedMinus: {},
  PressedReset: {},
  PressedPlus: {},
})

export const Counter = Nitro.component({
  name: 'Counter',
  model: Schema.Struct({ count: Schema.Number }),
  message: CounterMessage,
}).make({
  init: () => ({ count: 0 }),
  update: {
    PressedMinus: $ => $.evolve({ count: count => count - 1 }),
    PressedReset: $ => $.evolve({ count: 0 }),
    PressedPlus: $ => $.evolve({ count: count => count + 1 }),
  },
  view: (h, model) =>
    h.view.layout({ ...Look.pad, alignItems: 'center' }).children(
      h.text.testId('counter-count').style(Look.big).children(String(model.count)),
      h.view.layout({ flexDirection: 'row', gap: 12 }).children(
        Look.button(h, 'counter-minus', 'Minus', CounterMessage.PressedMinus()),
        Look.button(h, 'counter-reset', 'Reset', CounterMessage.PressedReset()),
        Look.button(h, 'counter-plus', 'Plus', CounterMessage.PressedPlus()),
      ),
      h.text.style(Look.small).children('Each press is one Message and one draw.'),
    ),
})
