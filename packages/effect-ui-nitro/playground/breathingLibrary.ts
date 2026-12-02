/**
 * Breathing library: one card per pattern, two to a row, each with a small
 * live form drawn by a shader (the sigh's flower, box's cube, 4-7-8's dense
 * sphere, coherent breathing's sparse one) and a bookmark. Tap a card to
 * open that pattern's session at full size; Back to library returns.
 *
 * The previews breathe on their own: `idle` asks the shader for its own
 * slow cycle, so no JavaScript runs for them at all, not even phase
 * targets. A preview scrolled out of sight skips its GPU work on the
 * native side. One shader view per card, and none for the cards while a
 * session is open.
 *
 * Which cards are saved is an explicit field per card in the Model, kept in
 * memory only.
 */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import { BOOKMARK, ICON } from './breathIcons.ts'
import { formOfPattern, forms, type FormId } from './breathForms.ts'
import type { PatternId } from './breathPattern.ts'
import { Breathing, ShaderSupport } from './breathing.ts'
import * as Look from './look.ts'

export interface Card {
  readonly pattern: PatternId
  readonly title: string
  readonly line: string
  readonly form: FormId
}

const card = (pattern: PatternId, title: string, line: string): Card => ({ pattern, title, line, form: formOfPattern[pattern] })

/** The cards, in order. */
export const CARDS: ReadonlyArray<Card> = [
  card('sigh', 'Physiological sigh', 'Two breaths in, one long out.'),
  card('box', 'Box breathing', 'In, hold, out, hold: four each.'),
  card('478', '4-7-8 breathing', 'In for 4, hold for 7, out for 8.'),
  card('coherent', 'Coherent breathing', 'In and out, 5.5 seconds each.'),
]

/** How big a card's preview is. */
export const PREVIEW = 132

const PatternIdSchema = Schema.Literals(['box', '478', 'sigh', 'coherent'])

/** One field per card: whether it is saved. */
const Saved = Schema.Struct({
  sigh: Schema.Boolean,
  box: Schema.Boolean,
  '478': Schema.Boolean,
  coherent: Schema.Boolean,
})

export const LibraryMessage = UiSchema.TaggedEnum({
  OpenedCard: { pattern: PatternIdSchema },
  ToggledSaved: { pattern: PatternIdSchema },
  ClosedSession: {},
})

const Model = Schema.Struct({
  open: Schema.NullOr(PatternIdSchema),
  saved: Saved,
})

export const BreathingLibrary = Nitro.component({
  name: 'BreathingLibrary',
  props: Schema.Struct({ shaderSupport: ShaderSupport }),
  model: Model,
  message: LibraryMessage,
}).make({
  init: () => ({ open: null, saved: { sigh: false, box: false, '478': false, coherent: false } }),
  update: {
    OpenedCard: ($, { pattern }) => $.evolve({ open: pattern }),
    ToggledSaved: ($, { pattern }) => $.evolve({ saved: saved => ({ ...saved, [pattern]: !saved[pattern] }) }),
    ClosedSession: $ => $.evolve({ open: null }),
  },
  view: (h, model) => {
    const open = model.open
    if (open !== null) {
      const shown = CARDS.find(each => each.pattern === open)!
      return h.view.layout(Look.page).children(
        h.view.layout({ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8 }).children(
          h.pressable
            .testId('library-back')
            .layout({ paddingVertical: 6 })
            .pressedStyle({ opacity: 0.5 })
            .on('press', LibraryMessage.ClosedSession())
            .children(h.text.style({ ...Look.label, color: Look.DIM }).children('All patterns')),
        ),
        Breathing(h, {
          props: {
            shaderSupport: h.props.shaderSupport,
            form: shown.form,
            patterns: [open],
            caption: `${shown.title}. ${shown.line}`,
          },
        }),
      )
    }
    const gpu = h.props.shaderSupport === 'gpu'
    const cardView = (each: Card) => {
      const form = forms[each.form]
      const saved = model.saved[each.pattern]
      return h.view
        .testId(`library-card-${each.pattern}`)
        .layout({ flex: 1 })
        .children(
          h.pressable
            .testId(`library-${each.pattern}`)
            .layout({ alignItems: 'center', paddingTop: 20, paddingBottom: 16, paddingHorizontal: 12, gap: 10 })
            .style({ background: Look.WASH, cornerRadius: 20, cornerCurve: 'continuous' })
            .pressedStyle({ opacity: 0.75 })
            .on('press', LibraryMessage.OpenedCard({ pattern: each.pattern }))
            .children(
              gpu
                ? h.shader
                    .testId(`library-${each.pattern}-preview`)
                    .layout({ width: PREVIEW, height: PREVIEW })
                    .set({
                      shader: form.shader,
                      color: Look.INK,
                      backdrop: Look.WASH,
                      intensity: form.intensity,
                      count: form.count,
                      // A little larger than full size: the preview is small.
                      dotSize: form.dotSize === undefined ? undefined : form.dotSize * 1.25,
                      idle: true,
                    })
                : // Without GPU shaders, a still orb.
                  h.shader
                    .testId(`library-${each.pattern}-preview`)
                    .layout({ width: PREVIEW, height: PREVIEW })
                    .style({ cornerRadius: PREVIEW / 2 })
                    .set({ shader: 'breath', color: Look.SEA, backdrop: Look.WASH, intensity: 0.8, phase: { value: 0.5, seconds: 0, step: 1 } }),
              h.text.style({ ...Look.label, fontWeight: 'semibold', textAlign: 'center' }).children(each.title),
              h.text.style({ ...Look.small, textAlign: 'center' }).children(each.line),
            ),
          // A sibling of the card, not inside it, so its tap never also opens the card.
          h.pressable
            .testId(`library-${each.pattern}-save`)
            .layout({ position: 'absolute', top: 8, right: 8, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' })
            .pressedStyle({ opacity: 0.5 })
            .on('press', LibraryMessage.ToggledSaved({ pattern: each.pattern }))
            .children(
              h.morph
                .testId(`library-${each.pattern}-bookmark`)
                .layout({ width: ICON, height: ICON })
                .set({
                  morphSpring: { duration: 0.35, damping: 0.9 },
                  outline: { points: BOOKMARK, stroke: Look.INK, lineWidth: 1.6, fill: saved ? Look.INK : '#11111100' },
                }),
            ),
        )
    }
    const rows: Array<ReadonlyArray<Card>> = []
    for (let i = 0; i < CARDS.length; i += 2) rows.push(CARDS.slice(i, i + 2))
    return h.scrollView.testId('library').layout({ flex: 1 }).set({ contentLayout: { padding: 16, gap: 12 } }).children(
      h.text.style(Look.small).children('Each card breathes on its own. Tap one to begin; the bookmark saves it.'),
      ...rows.map(pair =>
        h.view.layout({ flexDirection: 'row', gap: 12 }).children(
          ...pair.map(cardView),
          // An odd last card keeps its width.
          pair.length === 1 && h.view.layout({ flex: 1 }),
        ),
      ),
    )
  },
})
