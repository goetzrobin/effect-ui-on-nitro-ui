/**
 * Fluid: three gestures from Apple's "Designing Fluid Interfaces"
 * (WWDC 2018), on views the Fluid module moves (`.motion(...)`).
 *
 * 1. Cards: throw the top card. Where the flick would land (`project`)
 *    decides: past THROW_PAST it flies off at the finger's speed, else it
 *    springs back. The card under it grows while the top one flies. Catch
 *    a flying card and it stops under the finger.
 * 2. Flip: a sideways drag turns the card in 3D; let go and the turn's
 *    speed picks the face it lands on. A tap flips it. Catch it mid-turn.
 * 3. Sheet: a panel with three heights. A flick goes to the height nearest
 *    where it would land; past the ends it rubber-bands.
 *
 * Drag steps never reach the update: the host moves the view. The update
 * sees one Message when the finger lifts and one when a spring ends, and
 * picks the target with the pure functions below.
 */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'
import { DecelerationRate, nearest, project } from 'nitro-fluid/motion'

import * as Nitro from '../src/Nitro.ts'
import * as Look from './look.ts'

// THE DECISIONS

/** A card whose flick would land further than this from the middle is thrown. */
export const THROW_PAST = 150
/** Where a thrown card flies to: well off a phone screen. */
export const THROWN_TO = 600
/** Degrees a card leans per point it moves sideways. */
export const TILT = 0.06

export type CardFate = 'left' | 'right' | 'back'

/** Thrown left, thrown right, or back to the stack, from where the card was let go and how fast. */
export const cardFate = (x: number, velocityX: number): CardFate => {
  const lands = project(x, velocityX)
  return lands > THROW_PAST ? 'right' : lands < -THROW_PAST ? 'left' : 'back'
}

/** Degrees of turn per point of sideways drag: a drag across the card (about 300 points) is half a turn. */
export const TURN = 0.6

/**
 * The face a flip lands on: the turn nearest where it would come to rest,
 * one face either way from `face` at most.
 */
export const flipTarget = (face: number, rotationY: number, velocity: number): number =>
  nearest([face, face - 180, face + 180], project(rotationY, velocity))

/** How far down the sheet sits at each height, in points. 0 is fully open. */
export const SHEET_AREA = 440
export const SHEET_STOPS = { full: 0, middle: 200, low: 360 } as const
export type SheetStop = keyof typeof SHEET_STOPS

/** The resting height nearest where a flick of the sheet would land. */
export const sheetStop = (y: number, velocityY: number): SheetStop => {
  const at = nearest(Object.values(SHEET_STOPS), project(y, velocityY))
  return (Object.keys(SHEET_STOPS) as Array<SheetStop>).find(stop => SHEET_STOPS[stop] === at)!
}

// THE SCREEN

const SPRING: Nitro.Spring = { duration: 0.55, damping: 0.82 }
/** A throw does not bounce: it carries on at the finger's speed and slows to a stop off screen. */
const THROW_SPRING: Nitro.Spring = { duration: 0.6, damping: 1 }
const CARD_UNDER = 0.94
/** The motion id of a card at rest in the stack. */
const RESTING = -1

const Demo = Schema.Literals(['cards', 'flip', 'sheet'])
const Stop = Schema.Literals(['full', 'middle', 'low'])
const Phase = Schema.Literals(['rest', 'back', 'thrown', 'held'])

const Throw = Schema.Struct({ x: Schema.Number, y: Schema.Number, velocityX: Schema.Number, velocityY: Schema.Number })

export const FluidMessage = UiSchema.TaggedEnum({
  PickedDemo: { demo: Demo },
  CardDropped: Throw.fields,
  CardSettled: { id: Schema.Number, finished: Schema.Boolean },
  FlipDropped: { rotationY: Schema.Number, velocity: Schema.Number },
  FlipTapped: {},
  SheetDropped: { y: Schema.Number, velocityY: Schema.Number },
})

const DECK = ['Spring', 'Flick', 'Catch', 'Throw', 'Band', 'Turn']
const words = (n: number) => DECK[n % DECK.length]!
const speed = (pointsPerSecond: number) => `${Look.thousands(pointsPerSecond)} pt/s`

export const Fluid = Nitro.component({
  name: 'Fluid',
  model: Schema.Struct({
    demo: Demo,
    readout: Schema.String,
    /** The card on top, counting from 0. */
    card: Schema.Number,
    phase: Phase,
    /** The top card's motion: where to, how fast it started, and its id. */
    cardTo: Schema.Struct({ x: Schema.Number, y: Schema.Number, rotationZ: Schema.Number }),
    cardVelocity: Throw,
    cardMotion: Schema.Number,
    face: Schema.Number,
    flipVelocity: Schema.Number,
    flipMotion: Schema.Number,
    stop: Stop,
    sheetVelocity: Schema.Number,
    sheetMotion: Schema.Number,
  }),
  message: FluidMessage,
}).make({
  init: () => ({
    demo: 'cards' as const,
    readout: 'Throw the card, or let it go gently.',
    card: 0,
    phase: 'rest' as const,
    cardTo: { x: 0, y: 0, rotationZ: 0 },
    cardVelocity: { x: 0, y: 0, velocityX: 0, velocityY: 0 },
    cardMotion: RESTING,
    face: 0,
    flipVelocity: 0,
    flipMotion: 0,
    stop: 'low' as const,
    sheetVelocity: 0,
    sheetMotion: 0,
  }),
  update: {
    PickedDemo: ($, { demo }) =>
      $.evolve({
        demo: () => demo,
        readout: () =>
          demo === 'cards'
            ? 'Throw the card, or let it go gently.'
            : demo === 'flip'
              ? 'Drag sideways to turn the card, or tap it.'
              : 'Drag the sheet up or down, or flick it.',
      }),
    CardDropped: ($, drop) => {
      const fate = cardFate(drop.x, drop.velocityX)
      const lands = Math.round(project(drop.x, drop.velocityX))
      const readout = `Let go at ${speed(drop.velocityX)}, would land at ${lands}: ${fate === 'back' ? 'back to the stack' : `thrown ${fate}`}`
      if (fate === 'back') {
        return $.evolve({ phase: () => 'back' as const, cardTo: () => ({ x: 0, y: 0, rotationZ: 0 }), cardVelocity: () => drop, cardMotion: n => Math.max(n, 0) + 1, readout: () => readout })
      }
      const x = fate === 'right' ? THROWN_TO : -THROWN_TO
      // Keep the line the finger was on: the card leaves on the slope it was thrown at.
      const y = drop.y + project(0, drop.velocityY, DecelerationRate.fast)
      return $.evolve({
        phase: () => 'thrown' as const,
        cardTo: () => ({ x, y, rotationZ: x * TILT }),
        cardVelocity: () => drop,
        cardMotion: n => Math.max(n, 0) + 1,
        readout: () => readout,
      })
    },
    CardSettled: ($, { id, finished }) => {
      const model = $.model
      // A spring that something newer replaced. Only the current one counts.
      if (id !== model.cardMotion) return model
      if (!finished) return $.evolve({ phase: () => 'held' as const, readout: () => 'Caught in flight. It stopped under the finger.' })
      if (model.phase !== 'thrown') return $.evolve({ phase: () => 'rest' as const })
      return $.evolve({
        card: n => n + 1,
        phase: () => 'rest' as const,
        cardTo: () => ({ x: 0, y: 0, rotationZ: 0 }),
        cardVelocity: () => ({ x: 0, y: 0, velocityX: 0, velocityY: 0 }),
        cardMotion: () => RESTING,
      })
    },
    FlipDropped: ($, { rotationY, velocity }) => {
      const face = flipTarget($.model.face, rotationY, velocity)
      const turned = face !== $.model.face
      return $.evolve({
        face: () => face,
        flipVelocity: () => velocity,
        flipMotion: n => n + 1,
        readout: () =>
          `Let go turning at ${Look.thousands(velocity)} deg/s, at ${Math.round(rotationY - $.model.face)} degrees: ${turned ? 'flips over' : 'turns back'}`,
      })
    },
    FlipTapped: $ =>
      $.evolve({ face: n => n + 180, flipVelocity: () => 0, flipMotion: n => n + 1, readout: () => 'Tapped: a flip at rest speed.' }),
    SheetDropped: ($, { y, velocityY }) => {
      const stop = sheetStop(y, velocityY)
      return $.evolve({
        stop: () => stop,
        sheetVelocity: () => velocityY,
        sheetMotion: n => n + 1,
        readout: () => `Let go at ${speed(velocityY)}, would land at ${Math.round(project(y, velocityY))}: ${stop}`,
      })
    },
  },
  view: (h, model) => {
    const area = h.view.testId('fluid-area').layout({ height: SHEET_AREA, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' })
    const cardLayout: Nitro.Layout = { position: 'absolute', width: 220, height: 300, alignItems: 'center', justifyContent: 'center' }
    const cardLook: Nitro.Look = { cornerRadius: 18, cornerCurve: 'continuous', borderColor: Look.LINE }

    const cards = () => {
      const top = model.card
      const thrown = model.phase === 'thrown'
      const topMotion: Nitro.Motion =
        model.phase === 'rest' && model.cardMotion === RESTING
          ? { to: {}, id: RESTING }
          : {
              to: model.cardTo,
              spring: thrown ? THROW_SPRING : SPRING,
              velocity: { x: model.cardVelocity.velocityX, y: model.cardVelocity.velocityY, rotationZ: model.cardVelocity.velocityX * TILT },
              id: model.cardMotion,
            }
      return area.children(
        h.view
          .key(`card-${top + 1}`)
          .testId('fluid-card-under')
          .layout({ ...cardLayout, borderWidth: 1 })
          .style({ ...cardLook, background: Look.WASH })
          .motion({ to: { scale: thrown ? 1 : CARD_UNDER }, spring: SPRING, id: RESTING })
          .children(h.text.style({ ...Look.label, color: Look.DIM }).children(words(top + 1))),
        h.view
          .key(`card-${top}`)
          .testId('fluid-card')
          .layout({ ...cardLayout, borderWidth: 1 })
          .style({ ...cardLook, background: Look.PAPER, borderColor: Look.INK })
          .motion(topMotion)
          .drag({ tilt: TILT })
          .on('dragEnd', ({ translationX, translationY, velocityX, velocityY }) =>
            FluidMessage.CardDropped({ x: translationX, y: translationY, velocityX, velocityY }),
          )
          .on('motionEnd', ({ id, finished }) => FluidMessage.CardSettled({ id: Number(id), finished }))
          .children(h.text.style({ fontSize: 28, fontWeight: 'semibold', color: Look.INK }).children(words(top))),
      )
    }

    const flip = () => {
      const back = Math.round(model.face / 180) % 2 !== 0
      return area.children(
        h.pressable
          .testId('fluid-flip')
          .layout({ width: 240, height: 320, alignItems: 'center', justifyContent: 'center', borderWidth: 1 })
          .style({ cornerRadius: 18, cornerCurve: 'continuous', borderColor: Look.INK, background: back ? Look.INK : Look.PAPER })
          .motion({ to: { rotationY: model.face }, velocity: { rotationY: model.flipVelocity }, spring: SPRING, id: model.flipMotion })
          .drag({ turn: TURN })
          .on('press', FluidMessage.FlipTapped())
          .on('dragEnd', ({ rotationY, velocityRotationY }) =>
            FluidMessage.FlipDropped({ rotationY: rotationY ?? model.face, velocity: velocityRotationY ?? 0 }),
          )
          .children(
            // The back's words are turned too, so they read the right way round when the card shows its back.
            h.text
              .testId('fluid-flip-face')
              .style({ fontSize: 28, fontWeight: 'semibold', color: back ? Look.PAPER : Look.INK })
              .motion({ to: { rotationY: back ? 180 : 0 }, spring: false })
              .children(back ? 'Back' : 'Front'),
          ),
      )
    }

    const sheet = () =>
      area.children(
        h.text.style(Look.small).children('Behind the sheet'),
        h.view
          .testId('fluid-sheet')
          .layout({ position: 'absolute', left: 0, right: 0, top: 0, height: SHEET_AREA, paddingTop: 10, alignItems: 'center', gap: 12, borderWidth: 1 })
          .style({ background: Look.PAPER, borderColor: Look.INK, cornerRadius: 18, cornerCurve: 'continuous', maskedCorners: ['topLeft', 'topRight'] })
          .motion({ to: { y: SHEET_STOPS[model.stop] }, velocity: { y: model.sheetVelocity }, spring: SPRING, id: model.sheetMotion })
          .drag({ axis: 'y', bounds: { minY: SHEET_STOPS.full, maxY: SHEET_STOPS.low, dimension: SHEET_AREA } })
          .on('dragEnd', ({ translationY, velocityY }) => FluidMessage.SheetDropped({ y: translationY, velocityY }))
          .children(
            h.view.layout({ width: 36, height: 5 }).style({ background: Look.LINE, cornerRadius: 3 }),
            h.text.testId('fluid-sheet-stop').style(Look.label).children(`Resting: ${model.stop}`),
          ),
      )

    return h.view.layout(Look.pad).children(
      h.view.layout({ flexDirection: 'row', gap: 8 }).children(
        Look.button(h, 'fluid-cards', 'Cards', FluidMessage.PickedDemo({ demo: 'cards' }), model.demo === 'cards'),
        Look.button(h, 'fluid-flip-demo', 'Flip', FluidMessage.PickedDemo({ demo: 'flip' }), model.demo === 'flip'),
        Look.button(h, 'fluid-sheet-demo', 'Sheet', FluidMessage.PickedDemo({ demo: 'sheet' }), model.demo === 'sheet'),
      ),
      model.demo === 'cards' ? cards() : model.demo === 'flip' ? flip() : sheet(),
      h.text.testId('fluid-readout').style(Look.small).children(model.readout),
    )
  },
})
