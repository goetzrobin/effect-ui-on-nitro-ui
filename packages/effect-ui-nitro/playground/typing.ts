/**
 * Typing: a text field the Model follows. The phone owns the text while
 * the user types; the field is told the Model's text only when the two
 * differ (here, after Clear, or when the limit cuts the text).
 */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import * as Look from './look.ts'

export const LIMIT = 40

export const TypingMessage = UiSchema.TaggedEnum({
  ChangedText: { text: Schema.String },
  PressedClear: {},
})

export const Typing = Nitro.component({
  name: 'Typing',
  model: Schema.Struct({ text: Schema.String, changes: Schema.Number }),
  message: TypingMessage,
}).make({
  init: () => ({ text: '', changes: 0 }),
  update: {
    ChangedText: ($, { text }) => $.evolve({ text: text.slice(0, LIMIT), changes: n => n + 1 }),
    PressedClear: $ => $.evolve({ text: '' }),
  },
  view: (h, model) =>
    h.view.layout(Look.pad).children(
      h.textInput
        .testId('typing-field')
        .layout({ height: 44, paddingHorizontal: 12, borderWidth: 1 })
        .style({ borderColor: Look.LINE, cornerRadius: 8 })
        .placeholder('Type here')
        .value(model.text)
        .on('changeText', ({ text }) => TypingMessage.ChangedText({ text })),
      h.text.testId('typing-echo').style(Look.label).children(model.text === '' ? ' ' : model.text),
      h.text
        .testId('typing-count')
        .style(Look.small)
        .children(`${model.text.length} of ${LIMIT} letters. ${model.changes} changes.`),
      Look.button(h, 'typing-clear', 'Clear', TypingMessage.PressedClear()),
    ),
})
