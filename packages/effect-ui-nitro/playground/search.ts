/**
 * Search: notes searched off the main thread by the native note index
 * (`packages/nitro-note-index`), or on it by the same search in JavaScript,
 * side by side, with a moving dot and a frame meter to show the difference.
 *
 * - Swift, off main: each key press sends the field's text to the native
 *   side and returns at once. The native side waits 40 ms for typing to
 *   pause, searches on a background thread, and sends the newest results
 *   back.
 * - JS, on main: the same rule (`nitro-note-index/reference`), the same
 *   40 ms wait and the same limit, but the search runs in JavaScript, on
 *   the main thread, which also draws the screen.
 *
 * Both are a `NoteSearch` layer. The screen names which one it wants and
 * never branches on how it searches.
 *
 * The dot moves every frame. While the main thread is busy it cannot, so
 * a stall shows as the dot stopping, then jumping. The meter counts the
 * frames that came late and the longest gap. "Type for me" types the same
 * sentence in both modes, so two runs compare.
 *
 * Making the notes is JavaScript work on the main thread, once per count,
 * whichever mode is on. So is building the JS index.
 */
import { Command, Subscription, UiSchema } from '@effect/ui'
import { Context, Effect, Layer, Queue, Schema, Stream } from 'effect'
import { generateNotes } from 'nitro-note-index/generate'
import { NoteSearch, type NoteSearchShape } from 'nitro-note-index/effect'

import * as Nitro from '../src/Nitro.ts'
import { frameMeter } from './frameMeter.ts'
import * as Look from './look.ts'
import { movingDot } from './movingDot.ts'

export const NOTE_COUNTS = [20_000, 200_000] as const
export const NOTE_COUNT = NOTE_COUNTS[0]
/** What "Type for me" types, in both modes. */
export const SENTENCE = 'recovery plan for the next away game'
export const LETTER_MS = 100
/** How long the whole sentence stays in the field before it clears. */
export const PAUSE_MS = 1000

const Engine = Schema.Literals(['swift', 'js'])
type Engine = typeof Engine.Type

/** The two searches the screen can pick from. */
export class SearchEngines extends Context.Service<SearchEngines, Readonly<Record<Engine, NoteSearchShape>>>()(
  'Search/SearchEngines',
) {
  /** Each search is any NoteSearch layer: the native one, the main-thread one, or a fake. */
  static layer<E, R>(layers: Readonly<Record<Engine, Layer.Layer<NoteSearch, E, R>>>): Layer.Layer<SearchEngines, E, R> {
    return Layer.effect(
      SearchEngines,
      Effect.gen(function* () {
        const swift = yield* Layer.build(layers.swift)
        const js = yield* Layer.build(layers.js)
        return { swift: Context.get(swift, NoteSearch), js: Context.get(js, NoteSearch) }
      }),
    )
  }
}

const Hit = Schema.Struct({ id: Schema.String, title: Schema.String })
type Hit = typeof Hit.Type

/**
 * The notes for the current count, and their titles by id so a result row
 * can show one. Both searches get the same notes; only one count is kept.
 */
let made: { count: number; notes: ReturnType<typeof generateNotes>; titles: Map<string, string> } | undefined
const notesFor = (count: number) => {
  if (made?.count !== count) {
    made = undefined
    const notes = generateNotes(count)
    made = { count, notes, titles: new Map(notes.map(note => [note.id, note.title])) }
  }
  return made
}

export const SearchMessage = UiSchema.TaggedEnum({
  PickedEngine: { engine: Engine },
  PickedCount: { count: Schema.Number },
  Loaded: { engine: Engine, count: Schema.Number, ok: Schema.Boolean },
  ChangedQuery: { text: Schema.String },
  GotResults: {
    engine: Engine,
    query: Schema.String,
    hits: Schema.Array(Hit),
    total: Schema.Number,
    tookMs: Schema.Number,
  },
  PressedType: {},
  FinishedTyping: {},
  ReadMeter: { late: Schema.Number, worstMs: Schema.Number },
  PressedReset: {},
})
type SearchMessage = typeof SearchMessage.Type

/** Makes the notes (once per count) and gives them to one search. Answers whether it worked. */
export class LoadNotes extends Command.Service<LoadNotes>()('Search/LoadNotes', {
  args: { engine: Engine, count: Schema.Number },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const engines = yield* SearchEngines
      return ({ engine, count }) =>
        Effect.suspend(() =>
          engines[engine].load(notesFor(count).notes).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          ),
        )
    }),
  )
}

/** Empties the search not in use, so the phone holds one index, not two. */
export class ClearNotes extends Command.Service<ClearNotes>()('Search/ClearNotes', {
  args: { engine: Engine },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const engines = yield* SearchEngines
      return ({ engine }) => engines[engine].load([]).pipe(Effect.ignore)
    }),
  )
}

/** Tells one search the newest text. Returns at once; the answer comes through `answers`. */
export class SendQuery extends Command.Service<SendQuery>()('Search/SendQuery', {
  args: { engine: Engine, text: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const engines = yield* SearchEngines
      return ({ engine, text }) => engines[engine].query(text)
    }),
  )
}

/** What the Search screen needs, given SearchEngines. */
export const SearchCommands = Layer.mergeAll(LoadNotes.layer, ClearNotes.layer, SendQuery.layer)

const answers = (engine: Engine) =>
  Subscription.make('Search/results', [engine], () =>
    Stream.unwrap(
      Effect.map(Effect.service(SearchEngines), engines =>
        engines[engine].results.pipe(
          Stream.map(found =>
            SearchMessage.GotResults({
              engine,
              query: found.query,
              hits: found.ids.map(id => ({ id, title: made?.titles.get(id) ?? id })),
              total: found.total,
              tookMs: Math.round(found.tookMs * 10) / 10,
            }),
          ),
        ),
      ),
    ),
  )

/** A new `resets` number starts a new meter, from zero. */
const meter = (resets: number) =>
  Subscription.make('Search/meter', [resets], () =>
    Stream.unwrap(
      Nitro.Host.use(host =>
        Effect.succeed(frameMeter(host.natives).pipe(Stream.map(reading => SearchMessage.ReadMeter(reading)))),
      ),
    ),
  )

/**
 * Types SENTENCE: the first letter at once, then one more each time a frame
 * comes at least LETTER_MS after the last. After a stall the next letter
 * comes on the next frame, not several at once, as a person's would.
 * Then it waits PAUSE_MS, clears the field and says it is done.
 */
const typer = (run: number) =>
  Subscription.make('Search/typer', [run], () =>
    Stream.callback<SearchMessage, never, Nitro.Host>(queue =>
      Effect.gen(function* () {
        const { natives } = yield* Nitro.Host
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            let typed = 1
            let last = natives.now()
            let id = 0
            Queue.offerUnsafe(queue, SearchMessage.ChangedQuery({ text: SENTENCE.slice(0, typed) }))
            const tick = (): void => {
              const at = natives.now()
              if (typed < SENTENCE.length) {
                if (at - last >= LETTER_MS) {
                  typed++
                  last = at
                  Queue.offerUnsafe(queue, SearchMessage.ChangedQuery({ text: SENTENCE.slice(0, typed) }))
                }
              } else if (at - last >= PAUSE_MS) {
                Queue.offerUnsafe(queue, SearchMessage.ChangedQuery({ text: '' }))
                Queue.offerUnsafe(queue, SearchMessage.FinishedTyping())
                return
              }
              id = natives.requestAnimationFrame(tick)
            }
            id = natives.requestAnimationFrame(tick)
            return () => natives.cancelAnimationFrame(id)
          }),
          stop => Effect.sync(stop),
        )
      }),
    ),
  )

const ResultRow = Nitro.component({
  name: 'SearchRow',
  props: Schema.Struct({ item: Hit, index: Schema.Number }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({ Nothing: {} }),
}).make({
  init: () => ({}),
  update: { Nothing: $ => $.model },
  view: h =>
    h.view
      .layout({ height: 48, paddingHorizontal: 16, justifyContent: 'center' })
      .children(h.text.set({ numberOfLines: 1 }).style(Look.label).children(h.props.item.title)),
})

const Model = Schema.Struct({
  engine: Engine,
  count: Schema.Number,
  /** Notes in the active search: 0 while loading, -1 when loading failed. */
  loaded: Schema.Number,
  text: Schema.String,
  /** The query the shown results are for. */
  answered: Schema.String,
  hits: Schema.Array(Hit),
  total: Schema.Number,
  tookMs: Schema.Number,
  isTyping: Schema.Boolean,
  /** Which "Type for me" this is. A new number starts again from the first letter. */
  typingRun: Schema.Number,
  late: Schema.Number,
  worstMs: Schema.Number,
  resets: Schema.Number,
})

const where = (engine: Engine) => (engine === 'swift' ? 'off the main thread' : 'on the main thread')

export const Search = Nitro.component({
  name: 'Search',
  model: Model,
  message: SearchMessage,
}).make({
  init: $ =>
    $.set({
      engine: 'swift' as Engine,
      count: NOTE_COUNT,
      loaded: 0,
      text: '',
      answered: '',
      hits: [],
      total: 0,
      tookMs: 0,
      isTyping: false,
      typingRun: 0,
      late: 0,
      worstMs: 0,
      resets: 0,
    }).run(
      LoadNotes.make({ engine: 'swift', count: NOTE_COUNT }).pipe(
        Command.map(ok => SearchMessage.Loaded({ engine: 'swift', count: NOTE_COUNT, ok })),
      ),
    ),
  update: {
    PickedEngine: ($, { engine }) =>
      engine === $.model.engine
        ? $.model
        : $.evolve({ engine: () => engine, loaded: 0, hits: [], total: 0, answered: '' }).run(
            ClearNotes.make({ engine: $.model.engine }).pipe(Command.asNoop),
            LoadNotes.make({ engine, count: $.model.count }).pipe(
              Command.map(ok => SearchMessage.Loaded({ engine, count: $.model.count, ok })),
            ),
          ),
    PickedCount: ($, { count }) =>
      count === $.model.count
        ? $.model
        : $.evolve({ count, loaded: 0 }).run(
            LoadNotes.make({ engine: $.model.engine, count }).pipe(
              Command.map(ok => SearchMessage.Loaded({ engine: $.model.engine, count, ok })),
            ),
          ),
    // A load the person has since moved on from is ignored. A search that
    // was just switched to has had no query yet: send it the field's text.
    Loaded: ($, { engine, count, ok }) =>
      engine !== $.model.engine || count !== $.model.count
        ? $.model
        : !ok
          ? $.evolve({ loaded: -1 })
          : $.model.text === ''
            ? $.evolve({ loaded: count })
            : $.evolve({ loaded: count }).run(SendQuery.make({ engine, text: $.model.text }).pipe(Command.asNoop)),
    ChangedQuery: ($, { text }) =>
      $.evolve({ text }).run(SendQuery.make({ engine: $.model.engine, text }).pipe(Command.asNoop)),
    // Only results for what the field shows now, from the search in use.
    GotResults: ($, { engine, query, hits, total, tookMs }) =>
      engine === $.model.engine && query === $.model.text ? $.evolve({ hits, total, tookMs, answered: query }) : $.model,
    PressedType: $ =>
      $.model.isTyping
        ? $.evolve({ isTyping: false })
        : $.evolve({ isTyping: true, typingRun: n => n + 1 }),
    FinishedTyping: $ => $.evolve({ isTyping: false }),
    ReadMeter: ($, { late, worstMs }) =>
      late === $.model.late && worstMs === $.model.worstMs ? $.model : $.evolve({ late, worstMs }),
    PressedReset: $ => $.evolve({ late: 0, worstMs: 0, resets: n => n + 1 }),
  },
  subscriptions: ({ model }) => [
    answers(model.engine),
    meter(model.resets),
    model.isTyping && typer(model.typingRun),
  ],
  view: (h, model) => {
    const readout =
      model.loaded < 0
        ? 'The notes could not be loaded.'
        : model.loaded === 0
          ? `Loading ${model.count} notes`
          : model.text === ''
            ? `${model.loaded} notes loaded.`
            : model.answered !== model.text
              ? 'Searching'
              : `${model.total} matches. Searched in ${model.tookMs} ms, ${where(model.engine)}.`
    const row = h.view.layout({ flexDirection: 'row', gap: 8 })
    return h.view.layout(Look.page).children(
      h.view.layout(Look.pad).children(
        row.children(
          Look.button(h, 'search-swift', 'Swift, off main', SearchMessage.PickedEngine({ engine: 'swift' }), model.engine === 'swift'),
          Look.button(h, 'search-js', 'JS, on main', SearchMessage.PickedEngine({ engine: 'js' }), model.engine === 'js'),
        ),
        row.children(
          ...NOTE_COUNTS.map(count =>
            Look.button(
              h,
              `search-count-${count}`,
              `${Look.thousands(count)} notes`,
              SearchMessage.PickedCount({ count }),
              model.count === count,
            ),
          ),
        ),
        movingDot(h, 'search'),
        h.view.layout({ flexDirection: 'row', alignItems: 'center', gap: 8 }).children(
          h.text
            .testId('search-meter')
            .layout({ flex: 1 })
            .style(Look.small)
            .children(`Late frames: ${model.late}. Longest stall: ${model.worstMs} ms.`),
          Look.button(h, 'search-meter-reset', 'Reset', SearchMessage.PressedReset()),
        ),
        row.children(
          Look.button(h, 'search-type', model.isTyping ? 'Stop typing' : 'Type for me', SearchMessage.PressedType()),
        ),
        h.textInput
          .testId('search-field')
          .layout({ height: 44, paddingHorizontal: 12, borderWidth: 1 })
          .style({ borderColor: Look.LINE, cornerRadius: 8 })
          .placeholder(model.loaded > 0 ? `Search ${model.loaded} notes` : 'Loading notes')
          .value(model.text)
          .on('changeText', ({ text }) => SearchMessage.ChangedQuery({ text })),
        h.text.testId('search-readout').style(Look.small).children(readout),
      ),
      Look.rule(h),
      h.list.testId('search-results').rows({ items: model.hits, key: hit => hit.id, row: ResultRow, estimatedHeight: 48 }),
    )
  },
})
