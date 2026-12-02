/**
 * Markdown drawn with native views, from text that may still be streaming.
 *
 * `Markdown` keeps the parser's state per message id (`blocksFor`), so a
 * new piece of a reply is read from the start of its last block, not from
 * the start of the reply. Each block is its own child component,
 * `MarkdownBlock`, whose props are the block object. The parser keeps the
 * objects of blocks that did not change, and Effect UI skips a child whose
 * props did not change, so a new word draws only the last block.
 *
 * Nitro UI's label has one style for all its text: no styled runs, no
 * italic, no monospace system font (`font` takes a bundled font file). So:
 *
 * - A paragraph in one style is one label.
 * - A paragraph with bold, code or links is a wrapping row of labels, one
 *   per word. Lines break between words, as in a label, but the line
 *   height and the space at the end of a line are not quite a label's.
 * - Italic is drawn in grey, and inline code on a grey chip, in the
 *   system font.
 */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import * as Nitro from '../../src/Nitro.ts'
import * as Look from '../look.ts'
import { type Block, type Run, type State, advance, start } from './markdown.ts'

/** The line height of a paragraph. */
export const BODY_LINE = 22
const BODY: Nitro.TextLook = { fontSize: 16, lineHeight: BODY_LINE, color: Look.INK }
const HEADINGS: Record<number, Nitro.TextLook> = {
  1: { fontSize: 22, lineHeight: 28, fontWeight: 'bold', color: Look.INK },
  2: { fontSize: 19, lineHeight: 25, fontWeight: 'semibold', color: Look.INK },
  3: { fontSize: 17, lineHeight: 23, fontWeight: 'semibold', color: Look.INK },
}
const CODE: Nitro.TextLook = { fontSize: 14, lineHeight: 20, color: Look.INK }

// THE PARSER'S STATE, PER MESSAGE

const states = new Map<string, State>()
const KEEP = 200

/**
 * The blocks of message `id` with this text. Reads only what changed since
 * the last call for the same id, when the text went on from the last one.
 */
export const blocksFor = (id: string, text: string, isStreaming: boolean): ReadonlyArray<Block> => {
  const next = advance(states.get(id) ?? start(), text, { open: isStreaming })
  states.delete(id)
  states.set(id, next)
  // Oldest first in a Map: let go of messages long scrolled past.
  if (states.size > KEEP) states.delete(states.keys().next().value!)
  return next.blocks
}

/** The blocks drawn, by test id, in order. Tests read it to check that only the last block is drawn again. */
export const stats = { drawn: [] as Array<string> }

// ONE BLOCK

const BlockMessage = UiSchema.TaggedEnum({ PressedLink: { href: Schema.String } })
export const MarkdownEvents = UiSchema.TaggedEnum({ OpenedLink: { href: Schema.String } })

const lookOf = (run: Run, base: Nitro.TextLook): Nitro.TextLook => ({
  ...base,
  ...(run.bold ? { fontWeight: 'semibold' as const } : {}),
  ...(run.italic ? { color: Look.DIM } : {}),
  ...(run.code ? { ...CODE, background: Look.WASH, cornerRadius: 4 } : {}),
  ...(run.href !== undefined ? { color: Look.LINK } : {}),
})

const isPlain = (runs: ReadonlyArray<Run>): boolean =>
  runs.length <= 1 && runs.every(run => !run.bold && !run.italic && !run.code && run.href === undefined)

/** A line of runs: one label when it is all one plain style, else a label per word. */
const runsView = (h: Nitro.H<typeof BlockMessage.Type>, id: string, runs: ReadonlyArray<Run>, base: Nitro.TextLook) => {
  if (isPlain(runs)) return h.text.testId(id).style(base).children(runs[0]?.text ?? '')
  // A word with the spaces after it. Spaces at the start of a run go to the word before, so no label starts with one.
  const words: Array<{ run: Run; word: string }> = []
  for (const run of runs) {
    for (const token of run.text.match(/\s+|\S+\s*/g) ?? []) {
      const last = words[words.length - 1]
      if (last !== undefined && token.trim() === '') last.word += token
      else words.push({ run, word: token })
    }
  }
  return h.view.testId(id).layout({ flexDirection: 'row', flexWrap: 'wrap' }).children(
    ...words.map(({ run, word }) => {
      const label = h.text.style(lookOf(run, base)).children(word)
      return run.href ? label.on('press', BlockMessage.PressedLink({ href: run.href })) : label
    }),
  )
}

const blockView = (
  h: Nitro.H<typeof BlockMessage.Type>,
  id: string,
  block: Block,
  base: Nitro.TextLook,
): Nitro.NoTextContent<typeof BlockMessage.Type> => {
  switch (block._tag) {
    case 'Paragraph':
      return runsView(h, id, block.runs, base)
    case 'Heading':
      return runsView(h, id, block.runs, HEADINGS[block.level] ?? HEADINGS[3]!)
    case 'Rule':
      return h.view.testId(id).layout({ height: 1, marginVertical: 4 }).style({ background: Look.LINE })
    case 'Code':
      return h.view
        .testId(id)
        .layout({ padding: 10, gap: 4 })
        .style({ background: Look.WASH, cornerRadius: 8 })
        .children(
          block.lang !== '' && h.text.style(Look.small).children(block.lang),
          h.text.style(CODE).children(block.code === '' ? ' ' : block.code),
        )
    case 'Quote':
      return h.view
        .testId(id)
        .layout({ flexDirection: 'row', gap: 10 })
        .children(
          h.view.layout({ width: 3 }).style({ background: Look.LINE, cornerRadius: 1.5 }),
          h.view
            .layout({ flex: 1, gap: 8 })
            .children(...block.blocks.map((inner, index) => blockView(h, `${id}.${index}`, inner, { ...base, color: Look.DIM }))),
        )
    case 'List':
      return h.view.testId(id).layout({ gap: 4 }).children(
        ...block.items.map((item, index) =>
          h.view.layout({ flexDirection: 'row' }).children(
            h.text
              .layout({ width: block.ordered ? 26 : 18 })
              .style(base)
              .children(block.ordered ? `${block.start + index}.` : '•'),
            h.view
              .layout({ flex: 1, gap: 4 })
              .children(...item.map((inner, at) => blockView(h, `${id}.${index}.${at}`, inner, base))),
          ),
        ),
      )
  }
}

/** One top level block. Drawn again only when its block object changes. */
export const MarkdownBlock = Nitro.component({
  name: 'MarkdownBlock',
  props: Schema.Struct({ block: Schema.Any, id: Schema.String, color: Schema.String }),
  model: Schema.Struct({}),
  message: BlockMessage,
  events: MarkdownEvents,
}).make({
  init: () => ({}),
  update: {
    PressedLink: ($, { href }) => (href === '' ? $.model : $.emit(MarkdownEvents.OpenedLink({ href }))),
  },
  view: h => {
    if (stats.drawn.length > 5000) stats.drawn.length = 0
    stats.drawn.push(h.props.id)
    return blockView(h, h.props.id, h.props.block as Block, { ...BODY, color: h.props.color })
  },
})

// A WHOLE MESSAGE

const MarkdownMessage = UiSchema.TaggedEnum({ OpenedLink: { href: Schema.String } })

/** A message's text as markdown. While `isStreaming`, its last block is still being written. */
export const Markdown = Nitro.component({
  name: 'Markdown',
  props: Schema.Struct({ id: Schema.String, text: Schema.String, isStreaming: Schema.Boolean, color: Schema.String }),
  model: Schema.Struct({}),
  message: MarkdownMessage,
  events: MarkdownEvents,
}).make({
  init: () => ({}),
  update: {
    OpenedLink: ($, { href }) => $.emit(MarkdownEvents.OpenedLink({ href })),
  },
  view: h => {
    const { id, text, isStreaming, color } = h.props
    return h.view.testId(`md-${id}`).layout({ gap: 10 }).children(
      ...blocksFor(id, text, isStreaming).map(block =>
        MarkdownBlock(h, {
          key: block.key,
          props: { block, id: `md-${id}-${block.key}`, color },
          onEmit: { OpenedLink: ({ href }) => MarkdownMessage.OpenedLink({ href }) },
        }),
      ),
    )
  },
})
