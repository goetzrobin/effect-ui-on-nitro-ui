import { Effect, Exit, Fiber, Layer, Scope, Stream } from 'effect'
import { describe, expect, it } from 'vitest'
import { NoteSearch, NoteSearchError, results, TestNoteIndex } from '../src/effect/index.ts'
import type { Note } from '../src/types.ts'

const notes: Note[] = [
  { id: 'a', title: 'Apple pie', body: '', updatedAt: 2 },
  { id: 'b', title: 'Banana bread', body: 'apple', updatedAt: 1 },
]

/** Lets other fibers and resolved promises run. */
const settle = Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

/** Lets other fibers run until `ready` holds, or gives up after 200 rounds. */
const until = (ready: () => boolean) =>
  Effect.gen(function* () {
    for (let round = 0; round < 200 && !ready(); round++) yield* settle
  })

/** Builds NoteSearch.Test in a scope the test closes itself. */
const withTestLayer = <A, E>(
  body: (scope: Scope.Closeable) => Effect.Effect<A, E, NoteSearch | TestNoteIndex>,
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      const context = yield* Layer.buildWithScope(NoteSearch.Test, scope)
      return yield* body(scope).pipe(Effect.provide(context), Effect.ensuring(Scope.close(scope, Exit.void)))
    }),
  )

describe('NoteSearch', () => {
  it('the stream receives results in order, and only after the listener is in place', () =>
    withTestLayer(() =>
      Effect.gen(function* () {
        const search = yield* NoteSearch
        const { fake, clock } = yield* TestNoteIndex
        const loading = yield* search.load(notes).pipe(Effect.forkChild)
        yield* until(() => clock.pending > 0)
        clock.advance(0)
        yield* Fiber.join(loading)
        expect(fake.listenerCount).toBe(0)
        const fiber = yield* search.results.pipe(Stream.take(3), Stream.runCollect, Effect.forkChild)
        yield* until(() => fake.listenerCount === 1)
        expect(fake.listenerCount).toBe(1)
        for (const text of ['apple', 'banana', 'pie']) {
          yield* search.query(text)
          clock.advance(100)
          yield* settle
        }
        const results = yield* Fiber.join(fiber)
        expect(results.map((r) => [r.query, r.ids])).toEqual([
          ['apple', ['a', 'b']],
          ['banana', ['b']],
          ['pie', ['a']],
        ])
      }),
    ))

  it('the free `results` stream reads NoteSearch from the context', () =>
    withTestLayer(() =>
      Effect.gen(function* () {
        const search = yield* NoteSearch
        const { fake, clock } = yield* TestNoteIndex
        const fiber = yield* results.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
        yield* until(() => fake.listenerCount === 1)
        expect(fake.listenerCount).toBe(1)
        yield* search.query('anything')
        clock.advance(100)
        expect((yield* Fiber.join(fiber)).map((r) => r.query)).toEqual(['anything'])
      }),
    ))

  it('load waits until the index is built', () =>
    withTestLayer(() =>
      Effect.gen(function* () {
        const search = yield* NoteSearch
        const { clock } = yield* TestNoteIndex
        let loaded = false
        const fiber = yield* search.load(notes).pipe(
          Effect.tap(() => Effect.sync(() => (loaded = true))),
          Effect.forkChild,
        )
        yield* until(() => clock.pending > 0)
        yield* settle
        expect(loaded).toBe(false)
        clock.advance(0) // the fake builds the index now
        yield* Fiber.join(fiber)
        expect(loaded).toBe(true)
      }),
    ))

  it('ending the stream removes the listener', () =>
    withTestLayer(() =>
      Effect.gen(function* () {
        const search = yield* NoteSearch
        const { fake, clock } = yield* TestNoteIndex
        const fiber = yield* search.results.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
        yield* until(() => fake.listenerCount === 1)
        expect(fake.listenerCount).toBe(1)
        yield* search.query('apple')
        clock.advance(100)
        yield* Fiber.join(fiber)
        expect(fake.listenerCount).toBe(0)
      }),
    ))

  it('interrupting the stream removes the listener', () =>
    withTestLayer(() =>
      Effect.gen(function* () {
        const search = yield* NoteSearch
        const { fake } = yield* TestNoteIndex
        const fiber = yield* search.results.pipe(Stream.runDrain, Effect.forkChild)
        const second = yield* search.results.pipe(Stream.runDrain, Effect.forkChild)
        yield* until(() => fake.listenerCount === 2)
        expect(fake.listenerCount).toBe(2)
        yield* Fiber.interrupt(fiber)
        expect(fake.listenerCount).toBe(1)
        yield* Fiber.interrupt(second)
        expect(fake.listenerCount).toBe(0)
      }),
    ))

  it('closing the layer scope disposes the module', async () => {
    const fake = await withTestLayer((scope) =>
      Effect.gen(function* () {
        const { fake } = yield* TestNoteIndex
        expect(fake.disposed).toBe(false)
        yield* Scope.close(scope, Exit.void)
        return fake
      }),
    )
    expect(fake.disposed).toBe(true)
  })

  it('a failed load is a NoteSearchError', () =>
    withTestLayer(() =>
      Effect.gen(function* () {
        const search = yield* NoteSearch
        const { fake } = yield* TestNoteIndex
        fake.dispose()
        const error = yield* Effect.flip(search.load(notes))
        expect(error).toBeInstanceOf(NoteSearchError)
        expect(String(error.cause)).toMatch(/disposed/)
      }),
    ))

  it('NoteSearch.layer disposes what it made, once', async () => {
    let disposed = 0
    const made = {
      setNotes: async () => {},
      setQuery: () => {},
      addResultsListener: () => ({ remove: () => {} }),
      dispose: () => void disposed++,
    }
    await Effect.runPromise(Effect.scoped(Layer.build(NoteSearch.layer(() => made))))
    expect(disposed).toBe(1)
  })
})
