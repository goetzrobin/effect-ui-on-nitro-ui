/**
 * NoteSearch: the note index as an Effect service.
 *
 * - `load(notes)` sends the notes and waits until the new index is in use.
 * - `query(text)` sends the latest query and returns at once.
 * - `results` is a Stream of results. Each run of the stream adds one
 *   listener when it starts and removes it when it ends, fails or is
 *   interrupted.
 *
 * The module is disposed when the Layer's scope closes.
 */
import { Context, Data, Effect, Layer, Queue, Stream } from 'effect'
import { MainThreadNoteIndex, type MainThreadNoteIndexOptions } from '../mainThread'
import { FakeNoteIndex, type FakeNoteIndexOptions, TestClock } from '../testing'
import type { Note, NoteIndexApi, SearchResults } from '../types'

export class NoteSearchError extends Data.TaggedError('NoteSearchError')<{ readonly cause: unknown }> {}

/** The fake and its clock behind `NoteSearch.Test`, so a test can move time and look inside. */
export class TestNoteIndex extends Context.Service<
  TestNoteIndex,
  { readonly fake: FakeNoteIndex; readonly clock: TestClock }
>()('nitro-note-index/TestNoteIndex') {
  static layer(options: Omit<FakeNoteIndexOptions, 'clock'> = {}): Layer.Layer<TestNoteIndex> {
    return Layer.sync(TestNoteIndex, () => {
      const clock = new TestClock()
      return { fake: new FakeNoteIndex({ ...options, clock }), clock }
    })
  }
}

export interface NoteSearchShape {
  readonly load: (notes: ReadonlyArray<Note>) => Effect.Effect<void, NoteSearchError>
  readonly query: (text: string) => Effect.Effect<void>
  readonly results: Stream.Stream<SearchResults>
}

/**
 * Results waiting for a slow reader are capped. When the cap is reached the
 * oldest result goes, since only the newest one matters to a screen.
 */
const RESULTS_BUFFER = 16

const make = Effect.fnUntraced(function* <R>(acquire: Effect.Effect<NoteIndexApi, never, R>) {
  const index = yield* Effect.acquireRelease(acquire, (index) => Effect.sync(() => index.dispose()))
  return NoteSearch.of({
    load: (notes) =>
      Effect.tryPromise({
        try: () => index.setNotes(notes as Note[]),
        catch: (cause) => new NoteSearchError({ cause }),
      }),
    query: (text) => Effect.sync(() => index.setQuery(text)),
    results: Stream.callback<SearchResults>(
      (queue) =>
        Effect.acquireRelease(
          Effect.sync(() => index.addResultsListener((results) => void Queue.offerUnsafe(queue, results))),
          (subscription) => Effect.sync(() => subscription.remove()),
        ),
      { bufferSize: RESULTS_BUFFER, strategy: 'sliding' },
    ),
  })
})

export class NoteSearch extends Context.Service<NoteSearch, NoteSearchShape>()('nitro-note-index/NoteSearch') {
  /** A layer over any NoteIndex. `make` runs when the layer is built; `dispose` when its scope closes. */
  static layer(make_: () => NoteIndexApi): Layer.Layer<NoteSearch> {
    return Layer.effect(NoteSearch, make(Effect.sync(make_)))
  }

  /**
   * A layer that searches in JavaScript, on the calling thread: on the phone,
   * the main thread. For comparing with the native module, which searches
   * off it. Same debounce, limit and rules; see MainThreadNoteIndex.
   */
  static mainThread(options: MainThreadNoteIndexOptions = {}): Layer.Layer<NoteSearch> {
    return NoteSearch.layer(() => new MainThreadNoteIndex(options))
  }

  /**
   * A layer over FakeNoteIndex with a TestClock. It also provides TestNoteIndex,
   * so a test can move the clock and read the fake's listener count.
   * The native layer is `NoteSearchLive` in `nitro-note-index/effect/live`.
   */
  static readonly Test: Layer.Layer<NoteSearch | TestNoteIndex> = Layer.effect(
    NoteSearch,
    make(Effect.gen(function* () {
      return (yield* TestNoteIndex).fake
    })),
  ).pipe(Layer.provideMerge(TestNoteIndex.layer()))
}

/** The results stream, for code that has NoteSearch in its context, such as an Effect UI Subscription. */
export const results: Stream.Stream<SearchResults, never, NoteSearch> = Stream.unwrap(
  Effect.gen(function* () {
    return (yield* NoteSearch).results
  }),
)
