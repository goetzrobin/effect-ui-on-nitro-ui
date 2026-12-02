/**
 * ChatScroller: the ChatScroll module as an Effect service.
 *
 *   const handle = yield* scroller.attach(listView, dockView)
 *   yield* handle.pin('user-4', 8)
 *   handle.changes // Stream of ChatScrollState
 *
 * `attach` is scoped: closing the scope lets go of the list. The module is
 * made once, when the layer is built; one list is attached at a time, and a
 * newer attach wins (the older one's scope then lets go of nothing).
 */
import { Context, Effect, Layer, Queue, type Scope, Stream } from 'effect'
import { FakeChatScroll } from '../testing/FakeChatScroll'
import { type ChatScrollApi, type ChatScrollOptions, type ChatScrollState, DEFAULT_OPTIONS } from '../types'

export interface ChatScrollHandle {
  /** The list's position as the phone reports it. */
  readonly changes: Stream.Stream<ChatScrollState>
  readonly state: Effect.Effect<ChatScrollState>
  /** Scrolls the message to the top and leaves room for its reply. */
  readonly pin: (itemId: string, index: number) => Effect.Effect<void>
  readonly scrollToBottom: (animated?: boolean) => Effect.Effect<void>
  /** Moves this view (over the list) up with the dock for the keyboard. */
  readonly lift: (view: object) => Effect.Effect<void>
}

export interface ChatScrollerShape {
  /** Whether the module moves the composer for the keyboard. When false, the screen pads itself. */
  readonly handlesKeyboard: boolean
  readonly attach: (list: object, dock: object, options?: Partial<ChatScrollOptions>) => Effect.Effect<ChatScrollHandle, never, Scope.Scope>
}

const make = (api: ChatScrollApi): ChatScrollerShape => {
  let attachments = 0
  let current = 0
  return {
    handlesKeyboard: api.handlesKeyboard,
    attach: (list, dock, options = {}) =>
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<ChatScrollState>()
        const id = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const id = ++attachments
            current = id
            api.attach(list, dock, { ...DEFAULT_OPTIONS, ...options }, state => {
              Queue.offerUnsafe(queue, state)
            })
            return id
          }),
          id =>
            Effect.sync(() => {
              if (current !== id) return
              current = 0
              api.detach()
            }),
        )
        const isMine = () => current === id
        return {
          changes: Stream.fromQueue(queue),
          state: Effect.sync(() => api.state),
          pin: (itemId, index) =>
            Effect.sync(() => {
              if (isMine()) api.pin(itemId, index)
            }),
          scrollToBottom: (animated = true) =>
            Effect.sync(() => {
              if (isMine()) api.scrollToBottom(animated)
            }),
          lift: view =>
            Effect.sync(() => {
              if (isMine()) api.lift(view)
            }),
        } satisfies ChatScrollHandle
      }),
  }
}

/** A module that does nothing, for an app without it: no reports, and the screen pads itself for the keyboard. */
const none: ChatScrollApi = {
  handlesKeyboard: false,
  state: { offset: 0, contentHeight: 0, viewportHeight: 0, space: 0, cover: 0, isAtBottom: true, isDragging: false },
  attach: () => {},
  lift: () => {},
  detach: () => {},
  pin: () => {},
  scrollToBottom: () => {},
}

/** The fake behind `ChatScroller.Test`, so a test can lay the list out, drag it and move the keyboard. */
export class TestChatScroll extends Context.Service<TestChatScroll, { readonly fake: FakeChatScroll }>()('nitro-chat-scroll/TestChatScroll') {
  static readonly layer: Layer.Layer<TestChatScroll> = Layer.sync(TestChatScroll, () => ({ fake: new FakeChatScroll() }))
}

export class ChatScroller extends Context.Service<ChatScroller, ChatScrollerShape>()('nitro-chat-scroll/ChatScroller') {
  /** A layer over any ChatScroll: the native one (`nitro-chat-scroll/effect/live`) or a fake. */
  static layer(make_: () => ChatScrollApi): Layer.Layer<ChatScroller> {
    return Layer.sync(ChatScroller, () => make(make_()))
  }

  /** For an app without the module. */
  static readonly none: Layer.Layer<ChatScroller> = ChatScroller.layer(() => none)

  /** A layer over FakeChatScroll. It also provides TestChatScroll. */
  static readonly Test: Layer.Layer<ChatScroller | TestChatScroll> = Layer.effect(
    ChatScroller,
    Effect.gen(function* () {
      return make((yield* TestChatScroll).fake)
    }),
  ).pipe(Layer.provideMerge(TestChatScroll.layer))
}
