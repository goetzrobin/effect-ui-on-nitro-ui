/**
 * The Chat screen's scrolling on the fake phone, with nitro-chat-scroll's
 * fake: the fake plays the native module's rule on rows of known height,
 * and the test lays the list out where the phone would.
 */
import { Effect, Layer } from 'effect'
import { ChatScroller, TestChatScroll } from 'nitro-chat-scroll/effect'
import { FakeChatScroll } from 'nitro-chat-scroll/testing'
import { describe, expect, it } from 'vitest'

import { Chat } from '../playground/chat/chat.ts'
import { ChatServices } from '../playground/chat/data.ts'
import { ChatClient, type ChatMessage } from '../playground/chat/rpc.ts'
import { type FakeOptions, fakeServer } from '../playground/chat/server.ts'
import { fakeLayout } from '../src/testing/FakeLayout.ts'
import type { FakeView } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

/** Ten messages of 80 points each in a list 600 points tall: 800 points, so the end is 200 below the top. */
const HISTORY: ReadonlyArray<ChatMessage> = Array.from({ length: 10 }, (_, n) =>
  n % 2 === 0 ? { id: `u${n}`, role: 'user' as const, text: `Question ${n}` } : { id: `a${n}`, role: 'assistant' as const, text: `Answer ${n}` },
)

interface MountOptions extends FakeOptions {
  /** The scroll module's fake. Default: one that handles the keyboard, as on iOS. */
  readonly scroll?: FakeChatScroll
}

const mountChat = (options: MountOptions = {}) =>
  Effect.gen(function* () {
    const { scroll: given, ...serverOptions } = options
    const server = fakeServer({ firstWordMs: 0, wordMs: [0, 0], ...serverOptions })
    const scroller =
      given === undefined
        ? ChatScroller.Test
        : Layer.merge(ChatScroller.layer(() => given), Layer.succeed(TestChatScroll, { fake: given }))
    const services = Layer.mergeAll(ChatServices.pipe(Layer.provideMerge(ChatClient.inProcess(server.layer))), scroller)
    const context = yield* Layer.build(services)
    const app = yield* NitroTest.mount(Chat, { bottomInset: 34 }).pipe(Effect.provideContext(context as never))
    const scroll = (yield* TestChatScroll.pipe(Effect.provideContext(context as never))).fake
    yield* app.settle
    // The phone lays the list out once its rows are in.
    scroll.layout()
    yield* app.settle
    return { app, server, scroll }
  })

const wait = (ms: number) => Effect.promise(() => new Promise<void>(done => setTimeout(done, ms)))

const send = (app: NitroTest.Mounted<any, any>, text: string) =>
  Effect.gen(function* () {
    yield* app.type('composer-field', text)
    yield* app.press('composer-send')
  })

const lastRowId = (app: NitroTest.Mounted<any, any>) => app.view('chat-list').snapshot.at(-1)!.id

describe('opening a conversation', () => {
  it('hands the list and the composer dock to the scroll module, and starts at the end', () =>
    run(
      Effect.gen(function* () {
        const { app, scroll } = yield* mountChat({ history: HISTORY })
        expect(scroll.list === app.view('chat-list')).toBe(true)
        expect(scroll.dock === app.view('chat-dock')).toBe(true)
        expect(scroll.offset).toBe(200)
        // Put there, not scrolled to: nothing to see moving.
        expect(scroll.scrolls).toEqual([])
        expect(app.has('chat-latest')).toBe(false)
      }),
    ))

  it('lets go of the list when the screen goes away', () =>
    run(
      Effect.gen(function* () {
        const { scroll } = yield* Effect.scoped(mountChat({ history: HISTORY }))
        expect(scroll.isAttached).toBe(false)
        expect(scroll.log).toEqual(['attach', 'detach'])
      }),
    ))
})

describe('sending', () => {
  it('moves the sent message to the top with a smooth scroll, and leaves the right space under it', () =>
    run(
      Effect.gen(function* () {
        const { app, scroll } = yield* mountChat({ history: HISTORY, firstWordMs: 10_000 })
        yield* send(app, 'Next')
        expect(scroll.pinned).toEqual({ id: 'user-10', index: 10 })
        scroll.layout()
        // The message's row starts at 800; it sits 8 points under the top.
        expect(scroll.scrolls).toEqual([{ to: 792, animated: true, why: 'pin' }])
        expect(scroll.offset).toBe(792)
        // The message (80) and the waiting reply (80) are under the top: 600 - 8 - 160 is left empty.
        expect(scroll.space).toBe(432)
        expect(scroll.bottomInset).toBe(432)
      }),
    ))

  it('the space shrinks as the reply grows and reaches 0, and the list does not move or follow', () =>
    run(
      Effect.gen(function* () {
        const { app, scroll } = yield* mountChat({ history: HISTORY, firstWordMs: 10_000 })
        yield* send(app, 'Next')
        scroll.layout()
        const reply = lastRowId(app)
        for (const [height, space] of [
          [200, 312],
          [400, 112],
          [512, 0],
          [900, 0],
        ] as const) {
          scroll.heights.set(reply, height)
          scroll.layout()
          yield* app.settle
          expect(scroll.space).toBe(space)
          expect(scroll.offset).toBe(792)
        }
        // One scroll in all: the pin. Nothing chased the reply.
        expect(scroll.scrolls.map(each => each.why)).toEqual(['pin'])
      }),
    ))

  it('while words stream in, nothing scrolls, and Latest shows once the reply runs past the bottom', () =>
    run(
      Effect.gen(function* () {
        const { app, scroll, server } = yield* mountChat({ history: HISTORY, answers: ['one two three four five six'], wordMs: [5, 5] })
        yield* send(app, 'Next')
        // Each word makes the reply 100 points taller.
        for (let turn = 0; turn < 200 && server.stats.finished === 0; turn++) {
          yield* app.settle
          if (lastRowId(app).startsWith('reply-')) scroll.heights.set(lastRowId(app), 100 * Math.max(1, server.stats.words))
          scroll.layout()
          yield* wait(1)
        }
        for (let turn = 0; turn < 50 && !app.has('composer-send'); turn++) yield* app.settle
        expect(app.has('composer-send')).toBe(true)
        // The last word may have come after the last turn of the loop.
        expect(server.stats.words).toBe(6)
        scroll.heights.set(lastRowId(app), 600)
        scroll.layout()
        yield* app.settle
        expect(scroll.scrolls.map(each => each.why)).toEqual(['pin'])
        expect(scroll.offset).toBe(792)
        // 800 + 80 + 600 of reply ends past 792 + 600.
        expect(scroll.state.isAtBottom).toBe(false)
        expect(app.has('chat-latest')).toBe(true)
      }),
    ))
})

describe('Latest', () => {
  it('shows when the person scrolls up, scrolls to the end when pressed, and goes', () =>
    run(
      Effect.gen(function* () {
        const { app, scroll } = yield* mountChat({ history: HISTORY })
        expect(app.has('chat-latest')).toBe(false)
        scroll.drag(0)
        scroll.endDrag()
        yield* app.settle
        expect(app.has('chat-latest')).toBe(true)
        yield* app.press('chat-latest')
        expect(scroll.scrolls).toEqual([{ to: 200, animated: true, why: 'bottom' }])
        yield* app.settle
        expect(app.has('chat-latest')).toBe(false)
      }),
    ))

  it('scrolling down by hand to the end hides it too', () =>
    run(
      Effect.gen(function* () {
        const { app, scroll } = yield* mountChat({ history: HISTORY })
        scroll.drag(0)
        yield* app.settle
        expect(app.has('chat-latest')).toBe(true)
        scroll.drag(190)
        yield* app.settle
        expect(app.has('chat-latest')).toBe(false)
      }),
    ))
})

describe('the keyboard', () => {
  const bottomPadding = (view: FakeView) => fakeLayout().node(view.layoutNodePtr).values['Padding:3']

  it('with the module, the screen is not drawn again for it: the module keeps the end in view, inset and offset together', () =>
    run(
      Effect.gen(function* () {
        const { app, scroll } = yield* mountChat({ history: HISTORY })
        scroll.drag(200)
        scroll.endDrag()
        yield* app.settle
        app.phone.keyboard.setInset(300)
        scroll.keyboard(300)
        yield* app.settle
        expect(bottomPadding(app.view('chat'))).toEqual([34, 0])
        expect(scroll.dockLift).toBe(300)
        expect(scroll.bottomInset).toBe(300)
        // What was at the bottom (the end, at 800) is still at the bottom: 500 + (600 - 300).
        expect(scroll.offset).toBe(500)
        expect(app.has('chat-latest')).toBe(false)
      }),
    ))

  it('without it (Android for now), the screen pads itself from the keyboard inset, as before', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY, scroll: new FakeChatScroll({ handlesKeyboard: false }) })
        const screen = app.view('chat')
        expect(bottomPadding(screen)).toEqual([34, 0])
        for (const inset of [80, 200, 300]) app.phone.keyboard.setInset(inset)
        yield* app.settle
        expect(bottomPadding(screen)).toEqual([334, 0])
        app.phone.keyboard.setInset(0)
        yield* app.settle
        expect(bottomPadding(screen)).toEqual([34, 0])
      }),
    ))
})
