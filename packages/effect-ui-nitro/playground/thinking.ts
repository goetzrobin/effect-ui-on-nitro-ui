/**
 * A small "thinking" indicator for a chat: a short bar with a band of
 * light travelling across it (the `thinking` shader), and a word beside it.
 * The shader keeps its own time, so showing it costs no JavaScript per
 * frame. Without the shader view it is a still grey bar.
 *
 *   model.isThinking && thinkingIndicator(h, { id: 'chat-thinking' })
 */
import type * as Nitro from '../src/Nitro.ts'
import * as Look from './look.ts'

export interface ThinkingOptions {
  /** testID of the row; the bar is `${id}-bar`. Default `thinking`. */
  readonly id?: string
  /** Default `Thinking`. */
  readonly label?: string
}

export const thinkingIndicator = <Msg>(h: Nitro.H<Msg>, options: ThinkingOptions = {}) => {
  const id = options.id ?? 'thinking'
  return h.view
    .testId(id)
    .layout({ flexDirection: 'row', alignItems: 'center', gap: 10 })
    .children(
      h.shader
        .testId(`${id}-bar`)
        .layout({ width: 72, height: 10 })
        .style({ cornerRadius: 5 })
        .set({ shader: 'thinking', color: Look.INK, backdrop: Look.WASH, intensity: 0.9 }),
      h.text.style(Look.small).children(options.label ?? 'Thinking'),
    )
}
