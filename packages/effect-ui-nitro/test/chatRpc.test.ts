/**
 * The chat's RPC: the in-app fake server through Effect RPC, and the
 * NDJSON over HTTP client against the same handlers behind a web handler.
 */
import { Effect, Fiber, Layer, Stream } from 'effect'
import { FetchHttpClient, HttpEffect } from 'effect/http'
import { RpcSerialization, RpcServer } from 'effect/rpc'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'

import { ChatClient, ChatRpcs } from '../playground/chat/rpc.ts'
import { fakeServer, wordsOf } from '../playground/chat/server.ts'

const ANSWER = 'One **two** three\n\n- four\n- five'

const run = <A, E>(effect: Effect.Effect<A, E, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const client = Effect.service(ChatClient)

describe('the fake chat server, through Effect RPC', () => {
  it('streams the answer a word at a time, in order, and saves both messages', () => {
    const server = fakeServer({ firstWordMs: 0, wordMs: [0, 0], answers: [ANSWER] })
    return run(
      Effect.gen(function* () {
        const chat = yield* client
        const { replyId } = yield* chat.send({ id: 'm1', text: 'Hi' })
        const pieces = yield* Stream.runCollect(chat.reply(replyId))
        expect(pieces).toEqual(wordsOf(ANSWER))
        expect(pieces.join('')).toBe(ANSWER)
        expect(yield* chat.history).toEqual([
          { id: 'm1', role: 'user', text: 'Hi' },
          { id: replyId, role: 'assistant', text: ANSWER },
        ])
        expect(server.stats).toEqual({ words: pieces.length, interrupted: 0, finished: 1 })
      }).pipe(Effect.provide(ChatClient.inProcess(server.layer))),
    )
  })

  it('waits before the first word, then between words, on the Clock', () =>
    run(
      Effect.gen(function* () {
        const server = fakeServer({ firstWordMs: 700, wordMs: [50, 50], answers: ['a b c'] })
        const got: Array<string> = []
        const fiber = yield* Effect.gen(function* () {
          const chat = yield* client
          const { replyId } = yield* chat.send({ id: 'm1', text: 'Hi' })
          yield* Stream.runForEach(chat.reply(replyId), piece => Effect.sync(() => got.push(piece)))
        }).pipe(Effect.provide(ChatClient.inProcess(server.layer)), Effect.forkChild)
        yield* TestClock.adjust('699 millis')
        expect(got).toEqual([])
        yield* TestClock.adjust('1 millis')
        expect(got).toEqual(['a '])
        yield* TestClock.adjust('50 millis')
        expect(got).toEqual(['a ', 'b '])
        yield* TestClock.adjust('50 millis')
        yield* Fiber.join(fiber)
        expect(got).toEqual(['a ', 'b ', 'c'])
      }).pipe(Effect.provide(TestClock.layer())),
    ))

  it('stops making words when the client stops reading, and saves what was sent', () => {
    const server = fakeServer({ firstWordMs: 0, wordMs: [1, 1], answers: [ANSWER] })
    return run(
      Effect.gen(function* () {
        const chat = yield* client
        const { replyId } = yield* chat.send({ id: 'm1', text: 'Hi' })
        const first = yield* Stream.runCollect(Stream.take(chat.reply(replyId), 2))
        expect(first).toEqual(['One ', '**two** '])
        // Long enough for several more words, had the server gone on.
        yield* Effect.sleep('30 millis')
        expect(server.stats).toEqual({ words: 2, interrupted: 1, finished: 0 })
        const history = yield* chat.history
        expect(history[1]).toEqual({ id: replyId, role: 'assistant', text: 'One **two** ' })
      }).pipe(Effect.provide(ChatClient.inProcess(server.layer))),
    )
  })

  it('interrupting the fiber that reads the reply interrupts it on the server', () => {
    const server = fakeServer({ firstWordMs: 0, wordMs: [5, 5], answers: [ANSWER] })
    return run(
      Effect.gen(function* () {
        const chat = yield* client
        const { replyId } = yield* chat.send({ id: 'm1', text: 'Hi' })
        const fiber = yield* Effect.forkChild(Stream.runDrain(chat.reply(replyId)))
        yield* Effect.sleep('12 millis')
        yield* Fiber.interrupt(fiber)
        const words = server.stats.words
        yield* Effect.sleep('40 millis')
        expect(server.stats.words).toBe(words)
        expect(server.stats.interrupted).toBe(1)
        expect(words).toBeLessThan(wordsOf(ANSWER).length)
      }).pipe(Effect.provide(ChatClient.inProcess(server.layer))),
    )
  })

  it('refuses an empty message', () => {
    const server = fakeServer({ firstWordMs: 0, wordMs: [0, 0] })
    return run(
      Effect.gen(function* () {
        const chat = yield* client
        const error = yield* Effect.flip(chat.send({ id: 'm1', text: '  ' }))
        expect(error.reason).toBe('The message is empty.')
      }).pipe(Effect.provide(ChatClient.inProcess(server.layer))),
    )
  })
})

describe('the HTTP client, NDJSON', () => {
  /**
   * The fake's handlers behind Effect RPC's own HTTP server, as a web
   * handler, and `fetch` pointed at it. Nothing leaves the process, but
   * the request and the reply are real HTTP messages with an NDJSON body
   * that streams.
   */
  const overHttp = (server: ReturnType<typeof fakeServer>) =>
    Effect.gen(function* () {
      const app = yield* RpcServer.toHttpEffect(ChatRpcs)
      const handler = HttpEffect.toWebHandler(app)
      // The test's TypeScript has no DOM types; Node has Request.
      const WebRequest = (globalThis as unknown as { Request: new (url: string, init?: unknown) => never }).Request
      const fetch: typeof globalThis.fetch = (input, init) => handler(new WebRequest(String(input), init))
      return ChatClient.http('http://chat.test/rpc').pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)))
    }).pipe(Effect.provide(Layer.merge(server.layer, RpcSerialization.layerNdjson)))

  it('streams the reply in order and reads the history', () => {
    const server = fakeServer({ firstWordMs: 0, wordMs: [0, 0], answers: [ANSWER] })
    return run(
      Effect.gen(function* () {
        const layer = yield* overHttp(server)
        yield* Effect.gen(function* () {
          const chat = yield* client
          const { replyId } = yield* chat.send({ id: 'm1', text: 'Hi' })
          const pieces = yield* Stream.runCollect(chat.reply(replyId))
          expect(pieces.join('')).toBe(ANSWER)
          expect(pieces).toEqual(wordsOf(ANSWER))
          expect((yield* chat.history).map(message => message.role)).toEqual(['user', 'assistant'])
        }).pipe(Effect.provide(layer))
      }),
    )
  })

  it('hands each word on as it comes, not after the whole reply', () => {
    const server = fakeServer({ firstWordMs: 0, wordMs: [15, 15], answers: [ANSWER] })
    return run(
      Effect.gen(function* () {
        const layer = yield* overHttp(server)
        yield* Effect.gen(function* () {
          const chat = yield* client
          const { replyId } = yield* chat.send({ id: 'm1', text: 'Hi' })
          const seen: Array<number> = []
          yield* Stream.runForEach(chat.reply(replyId), () => Effect.sync(() => seen.push(server.stats.words)))
          // When the first word reached the client, the server had made only the first few.
          expect(seen[0]).toBeLessThan(3)
          expect(seen).toHaveLength(wordsOf(ANSWER).length)
        }).pipe(Effect.provide(layer))
      }),
    )
  })

  it('brings a server error back as a ChatError', () => {
    const server = fakeServer({ firstWordMs: 0, wordMs: [0, 0] })
    return run(
      Effect.gen(function* () {
        const layer = yield* overHttp(server)
        const error = yield* Effect.flip(Effect.flatMap(client, chat => chat.send({ id: 'm1', text: '' }))).pipe(Effect.provide(layer))
        expect(error._tag).toBe('ChatError')
        expect(error.reason).toBe('The message is empty.')
      }),
    )
  })
})
