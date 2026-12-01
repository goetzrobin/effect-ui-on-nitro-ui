/**
 * Frame budget: builds rows, each with some JavaScript work, in one of
 * three ways. Pick a way, a size (400, 5,000 or 50,000 rows) and the work
 * per row (Light or Heavy), press Build, and watch the dot while it runs.
 *
 * - Progressive: rows appear chunk by chunk, one chunk per frame.
 * - Atomic: rows are computed chunk by chunk, then appear all at once.
 *   Press Stop before the end and none appear.
 * - No chunking: everything in one go. The screen freezes until it is done.
 *
 * "Late frames" counts frames the screen missed since Build was pressed,
 * beside the compute time so far: when that is longer than a frame, No
 * chunking must freeze the screen. The dot is moved by JavaScript on every
 * frame, so a freeze shows as the dot stopping.
 *
 * Only the count and the last SHOWN rows are drawn, so 50,000 rows cost
 * the same to draw as 400.
 */
import { Subscription, UiSchema } from '@effect/ui'
import { Effect, Queue, Schema, Stream } from 'effect'

import { FrameBudget, type Mode } from '../src/FrameBudget.ts'
import * as Nitro from '../src/Nitro.ts'
import { frameMeter } from './frameMeter.ts'
import * as Look from './look.ts'
import { movingDot } from './movingDot.ts'

export const SIZES = [400, 5_000, 50_000] as const
export const ROWS = SIZES[0]
/** Loop turns per row. Measured, not assumed: see "compute". */
export const WORK_PER_ROW = 4000
/** Heavy rows hash their text this many times more. About three times the work of a Light row. */
export const HEAVY_ROUNDS = 400
/** How many of the newest rows are drawn. */
export const SHOWN = 50

const ModeSchema = Schema.Literals(['progressive', 'atomic', 'none'])
const WorkSchema = Schema.Literals(['light', 'heavy'])
export type Work = typeof WorkSchema.Type

export const FrameBudgetMessage = UiSchema.TaggedEnum({
  PickedMode: { mode: ModeSchema },
  PickedSize: { size: Schema.Number },
  PickedWork: { work: WorkSchema },
  PressedBuild: {},
  PressedStop: {},
  GotRows: { added: Schema.Number, newest: Schema.Array(Schema.String), computeMs: Schema.Number },
  Finished: { chunks: Schema.Number, frames: Schema.Number, computeMs: Schema.Number },
  ReadMeter: { late: Schema.Number, worstMs: Schema.Number },
})

/** A little real work: a string hash, many times over. Returns the row's text. */
export const computeRow = (index: number, work = WORK_PER_ROW): string => {
  let hash = 2166136261
  const seed = `row-${index}`
  for (let turn = 0; turn < work; turn++) {
    hash ^= seed.charCodeAt(turn % seed.length) + turn
    hash = Math.imul(hash, 16777619)
  }
  return `Row ${index + 1}  ${(hash >>> 0).toString(16).padStart(8, '0')}`
}

/** A Heavy row: a Light row, then its text hashed HEAVY_ROUNDS times. Real work, the same every time; not a sleep. */
export const computeHeavyRow = (index: number, rounds = HEAVY_ROUNDS): string => {
  const text = computeRow(index)
  let hash = 2166136261
  for (let round = 0; round < rounds; round++) {
    hash ^= round
    for (let at = 0; at < text.length; at++) {
      hash ^= text.charCodeAt(at)
      hash = Math.imul(hash, 16777619)
    }
  }
  return `${text}  ${(hash >>> 0).toString(16).padStart(8, '0')}`
}

const buildRows = (mode: Mode, size: number, work: Work, run: number) =>
  Subscription.make('FrameBudget/build', [mode, size, work, run], () =>
    Stream.callback<typeof FrameBudgetMessage.Type, never, FrameBudget | Nitro.Host>(queue =>
      Effect.forkScoped(
        Effect.gen(function* () {
          const budget = yield* FrameBudget
          const host = yield* Nitro.Host
          let computeMs = 0
          const report = yield* budget.run({
            mode,
            items: Array.from({ length: size }, (_, index) => index),
            compute: index => {
              const start = host.natives.now()
              const text = work === 'heavy' ? computeHeavyRow(index) : computeRow(index)
              computeMs += host.natives.now() - start
              return text
            },
            // Only the newest SHOWN rows travel in the Message; the count is all the screen needs of the rest.
            apply: rows =>
              Effect.sync(
                () =>
                  void Queue.offerUnsafe(
                    queue,
                    FrameBudgetMessage.GotRows({
                      added: rows.length,
                      newest: rows.slice(-SHOWN),
                      computeMs: Math.round(computeMs),
                    }),
                  ),
              ),
          })
          Queue.offerUnsafe(
            queue,
            FrameBudgetMessage.Finished({ chunks: report.chunks, frames: report.frames, computeMs: Math.round(computeMs) }),
          )
        }),
      ),
    ),
  )

const meter = Subscription.make(
  'FrameBudget/meter',
  Stream.unwrap(
    Nitro.Host.use(host =>
      Effect.succeed(
        frameMeter(host.natives).pipe(Stream.map(reading => FrameBudgetMessage.ReadMeter(reading))),
      ),
    ),
  ),
)

const Model = Schema.Struct({
  mode: ModeSchema,
  size: Schema.Number,
  work: WorkSchema,
  /** Which Build this is. A new number restarts the work, which stops the old run. */
  run: Schema.Number,
  isRunning: Schema.Boolean,
  /** Rows applied so far, and the newest SHOWN of them. */
  rowCount: Schema.Number,
  newest: Schema.Array(Schema.String),
  computeMs: Schema.Number,
  status: Schema.String,
  late: Schema.Number,
  lateAtBuild: Schema.Number,
  worstMs: Schema.Number,
})

const count = Look.thousands

export const FrameBudgetScreen = Nitro.component({
  name: 'FrameBudget',
  model: Model,
  message: FrameBudgetMessage,
}).make({
  init: () => ({
    mode: 'progressive' as Mode,
    size: 5_000,
    work: 'heavy' as Work,
    run: 0,
    isRunning: false,
    rowCount: 0,
    newest: [],
    computeMs: 0,
    status: 'Pick a way and press Build.',
    late: 0,
    lateAtBuild: 0,
    worstMs: 0,
  }),
  update: {
    PickedMode: ($, { mode }) => $.evolve({ mode }),
    PickedSize: ($, { size }) => $.evolve({ size }),
    PickedWork: ($, { work }) => $.evolve({ work: () => work }),
    PressedBuild: $ =>
      $.evolve({
        run: n => n + 1,
        isRunning: true,
        rowCount: 0,
        newest: [],
        computeMs: 0,
        status: 'Working',
        lateAtBuild: $.model.late,
      }),
    PressedStop: $ =>
      $.model.isRunning
        ? $.evolve({
            isRunning: false,
            status: $.model.mode === 'atomic' ? 'Stopped. Nothing applied.' : `Stopped after ${$.model.rowCount} rows.`,
          })
        : $.model,
    GotRows: ($, { added, newest, computeMs }) =>
      $.evolve({
        rowCount: n => n + added,
        newest: before => [...before, ...newest].slice(-SHOWN),
        computeMs,
      }),
    Finished: ($, { chunks, frames, computeMs }) =>
      $.evolve({
        isRunning: false,
        computeMs,
        status: `Done: ${chunks} chunks over ${frames} frames.`,
      }),
    ReadMeter: ($, { late, worstMs }) =>
      late === $.model.late && worstMs === $.model.worstMs ? $.model : $.evolve({ late, worstMs }),
  },
  subscriptions: ({ model }) => [meter, model.isRunning && buildRows(model.mode, model.size, model.work, model.run)],
  view: (h, model) => {
    const row = h.view.layout({ flexDirection: 'row', gap: 8 })
    const first = model.rowCount - model.newest.length
    return h.view.layout(Look.page).children(
      h.view.layout(Look.pad).children(
        row.children(
          Look.button(h, 'fb-progressive', 'Progressive', FrameBudgetMessage.PickedMode({ mode: 'progressive' }), model.mode === 'progressive'),
          Look.button(h, 'fb-atomic', 'Atomic', FrameBudgetMessage.PickedMode({ mode: 'atomic' }), model.mode === 'atomic'),
          Look.button(h, 'fb-none', 'No chunking', FrameBudgetMessage.PickedMode({ mode: 'none' }), model.mode === 'none'),
        ),
        row.children(
          ...SIZES.map(size =>
            Look.button(h, `fb-size-${size}`, count(size), FrameBudgetMessage.PickedSize({ size }), model.size === size),
          ),
          Look.button(h, 'fb-light', 'Light', FrameBudgetMessage.PickedWork({ work: 'light' }), model.work === 'light'),
          Look.button(h, 'fb-heavy', 'Heavy', FrameBudgetMessage.PickedWork({ work: 'heavy' }), model.work === 'heavy'),
        ),
        row.children(
          Look.button(h, 'fb-build', `Build ${count(model.size)} rows`, FrameBudgetMessage.PressedBuild()),
          Look.button(h, 'fb-stop', 'Stop', FrameBudgetMessage.PressedStop()),
        ),
        movingDot(h, 'fb'),
        h.text.testId('fb-status').style(Look.label).children(model.status),
        h.text
          .testId('fb-meter')
          .style(Look.small)
          .children(
            `Rows: ${model.rowCount}. Compute: ${model.computeMs} ms. Late frames: ${model.late - model.lateAtBuild}. Longest frame so far: ${model.worstMs} ms.`,
          ),
      ),
      Look.rule(h),
      h.scrollView
        .testId('fb-rows')
        .set({ contentLayout: { padding: 16, gap: 4 } })
        .children(
          model.rowCount > model.newest.length &&
            h.text.key('earlier').style(Look.small).children(`${count(first)} earlier rows not drawn. The newest ${model.newest.length}:`),
          ...model.newest.map((text, index) => h.text.key(String(first + index)).style(Look.small).children(text)),
        ),
    )
  },
})
