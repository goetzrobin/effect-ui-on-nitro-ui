/**
 * Touch: what a finger does, by recogniser.
 *
 * 1. The pad: "Down" while a finger rests on it (pressIn, then pressOut),
 *    and the press count goes up when the finger lifts on it. Slide off
 *    before lifting: no press.
 * 2. The tile: drag it, and it springs back to the middle when the finger
 *    lifts. A switch picks who moves it:
 *    - Through Effect UI: each pan step is a Message and a draw, so the
 *      tile shows how quickly a Message reaches the screen. The style has
 *      no spring while the finger is down, so each step moves the tile at
 *      once, and a spring once the finger lifts.
 *    - Direct: the host's pan recogniser moves the tile (`.drag(...)`),
 *      with no Message per step. One Message comes when the finger lifts.
 */
import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import * as Nitro from '../src/Nitro.ts'
import * as Look from './look.ts'

const Mode = Schema.Literals(['effect', 'direct'])

export const TouchMessage = UiSchema.TaggedEnum({
  PressedIn: {},
  PressedOut: {},
  Pressed: {},
  PickedMode: { mode: Mode },
  Panned: { state: Schema.String, x: Schema.Number, y: Schema.Number },
  Dropped: { x: Schema.Number, y: Schema.Number },
})

const SPRING: Nitro.Spring = { duration: 0.5, damping: 0.8 }

export const Touch = Nitro.component({
  name: 'Touch',
  model: Schema.Struct({
    isDown: Schema.Boolean,
    presses: Schema.Number,
    mode: Mode,
    x: Schema.Number,
    y: Schema.Number,
    isDragging: Schema.Boolean,
    pans: Schema.Number,
    drops: Schema.Number,
    droppedX: Schema.Number,
    droppedY: Schema.Number,
  }),
  message: TouchMessage,
}).make({
  init: () => ({
    isDown: false,
    presses: 0,
    mode: 'direct' as const,
    x: 0,
    y: 0,
    isDragging: false,
    pans: 0,
    drops: 0,
    droppedX: 0,
    droppedY: 0,
  }),
  update: {
    PressedIn: $ => $.evolve({ isDown: true }),
    PressedOut: $ => $.evolve({ isDown: false }),
    Pressed: $ => $.evolve({ presses: n => n + 1 }),
    PickedMode: ($, { mode }) => $.evolve({ mode: () => mode }),
    Panned: ($, { state, x, y }) =>
      state === 'ended' || state === 'cancelled'
        ? $.evolve({ x: 0, y: 0, isDragging: false, pans: n => n + 1 })
        : $.evolve({ x, y, isDragging: true, pans: n => n + 1 }),
    Dropped: ($, { x, y }) => $.evolve({ drops: n => n + 1, droppedX: x, droppedY: y }),
  },
  view: (h, model) => {
    const tile = h.view
      .testId('touch-tile')
      .layout({ width: 88, height: 88 })
      .style({ background: Look.INK, cornerRadius: 16 })
    const status =
      model.mode === 'effect'
        ? `Tile at ${Math.round(model.x)}, ${Math.round(model.y)}. Pan steps: ${model.pans}`
        : `Drags: ${model.drops}. Last let go at ${Math.round(model.droppedX)}, ${Math.round(model.droppedY)}`
    return h.view.layout(Look.pad).children(
      h.pressable
        .testId('touch-pad')
        .layout({ height: 120, alignItems: 'center', justifyContent: 'center', borderWidth: 1 })
        .style({ background: model.isDown ? Look.WASH : Look.PAPER, borderColor: Look.INK, cornerRadius: 12 })
        .on('pressIn', TouchMessage.PressedIn())
        .on('pressOut', TouchMessage.PressedOut())
        .on('press', TouchMessage.Pressed())
        .children(h.text.testId('touch-pad-state').style(Look.label).children(model.isDown ? 'Down' : 'Up')),
      h.text.testId('touch-presses').style(Look.small).children(`Presses: ${model.presses}`),
      h.view.layout({ flexDirection: 'row', gap: 8 }).children(
        Look.button(h, 'touch-effect', 'Through Effect UI', TouchMessage.PickedMode({ mode: 'effect' }), model.mode === 'effect'),
        Look.button(h, 'touch-direct', 'Direct', TouchMessage.PickedMode({ mode: 'direct' }), model.mode === 'direct'),
      ),
      h.view.layout({ height: 220, alignItems: 'center', justifyContent: 'center' }).children(
        model.mode === 'effect'
          ? tile
              .style({
                translateX: model.x,
                translateY: model.y,
                translationSpring: model.isDragging ? undefined : SPRING,
              })
              .on('pan', ({ state, translationX, translationY }) =>
                TouchMessage.Panned({ state, x: translationX, y: translationY }),
              )
          : tile
              .drag({ springBack: SPRING })
              .on('dragEnd', ({ translationX, translationY }) => TouchMessage.Dropped({ x: translationX, y: translationY })),
      ),
      h.text.testId('touch-pan').style(Look.small).children(status),
    )
  },
})
