import { Effect, Fiber, Scope, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { ChatScroller, TestChatScroll } from '../src/effect'
import { FakeChatScroll } from '../src/testing'

const run = <A>(effect: Effect.Effect<A, never, ChatScroller | TestChatScroll | Scope.Scope>): Promise<A> =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(ChatScroller.Test)))

/** A list of rows, as the fake phone's list has them. */
const listOf = (...ids: Array<string>) => ({ snapshot: ids.map(id => ({ id })) })

describe('ChatScroller', () => {
  it('attaches the list and the dock with the default options, and lets go when the scope closes', () =>
    run(
      Effect.gen(function* () {
        const fake = (yield* TestChatScroll).fake
        const scroller = yield* ChatScroller
        const list = listOf('a')
        const dock = {}
        const scope = yield* Scope.make()
        yield* scroller.attach(list, dock, { topGap: 16 }).pipe(Scope.provide(scope))
        expect(fake.list).toBe(list)
        expect(fake.dock).toBe(dock)
        yield* Scope.close(scope, Effect.void as never)
        expect(fake.isAttached).toBe(false)
        expect(fake.log).toEqual(['attach', 'detach'])
      }),
    ))

  it('a newer attach wins: the older scope closing does not let go of it', () =>
    run(
      Effect.gen(function* () {
        const fake = (yield* TestChatScroll).fake
        const scroller = yield* ChatScroller
        const first = yield* Scope.make()
        const old = yield* scroller.attach(listOf('a'), {}).pipe(Scope.provide(first))
        const second = listOf('b')
        yield* scroller.attach(second, {})
        yield* Scope.close(first, Effect.void as never)
        expect(fake.list).toBe(second)
        // The old handle no longer moves the list.
        yield* old.pin('a', 0)
        expect(fake.pinned).toBeUndefined()
      }),
    ))

  it('passes the reports on as a stream, and pin and scrollToBottom to the module', () =>
    run(
      Effect.gen(function* () {
        const fake = (yield* TestChatScroll).fake
        const scroller = yield* ChatScroller
        const list = listOf('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j')
        const handle = yield* scroller.attach(list, {})
        const fiber = yield* handle.changes.pipe(Stream.take(2), Stream.runCollect, Effect.forkScoped)
        yield* Effect.yieldNow
        fake.layout()
        fake.drag(0)
        const states = yield* Fiber.join(fiber)
        expect(states.map(state => state.isAtBottom)).toEqual([true, false])
        yield* handle.scrollToBottom()
        expect(fake.scrolls).toEqual([{ to: 200, animated: true, why: 'bottom' }])
        yield* handle.pin('j', 9)
        expect(fake.pinned).toEqual({ id: 'j', index: 9 })
      }),
    ))
})

describe('FakeChatScroll', () => {
  const OPTIONS = { topGap: 8, maxPinnedHeight: 120, bottomTolerance: 24, throttleMs: 100 }

  it('opens at the end and stays there as rows come, until a finger drags it', () => {
    const fake = new FakeChatScroll({ listHeight: 600 })
    const list = listOf('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j')
    fake.attach(list, {}, OPTIONS, () => {})
    fake.layout()
    expect(fake.offset).toBe(200)
    list.snapshot.push({ id: 'k' })
    fake.layout()
    expect(fake.offset).toBe(280)
    fake.drag(100)
    list.snapshot.push({ id: 'l' })
    fake.layout()
    expect(fake.offset).toBe(100)
  })

  it('waits for a pinned row the list does not have yet', () => {
    const fake = new FakeChatScroll({ listHeight: 600 })
    const list = listOf('a')
    fake.attach(list, {}, OPTIONS, () => {})
    fake.pin('b', 1)
    fake.layout()
    expect(fake.scrolls).toEqual([])
    list.snapshot.push({ id: 'b' })
    fake.layout()
    expect(fake.scrolls).toEqual([{ to: 72, animated: true, why: 'pin' }])
  })
})
