/**
 * The Native chat screen on the fake phone: the same fake server, Query and
 * Commands, speech and document picker as the Chat screen, with
 * nitro-chat-view's view drawing everything. The fake view records the
 * calls and keeps what the native view would show; the tests act as the
 * person through it.
 */
import { Effect, Layer } from 'effect'
import { Camera, Documents, Speech, TestDocuments, TestSpeech } from 'nitro-system/effect'
import { applyOps, type WireMessage } from 'nitro-chat-view/wire'
import { describe, expect, it } from 'vitest'

import { ChatServices } from '../playground/chat/data.ts'
import { NativeChat } from '../playground/chat/nativeChat.ts'
import { ChatClient, type ChatMessage } from '../playground/chat/rpc.ts'
import { type FakeOptions, fakeServer } from '../playground/chat/server.ts'
import { SystemCommands } from '../playground/system.ts'
import type { FakeChatView } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const HISTORY: ReadonlyArray<ChatMessage> = [
  { id: 'u0', role: 'user', text: 'How long should I rest?' },
  { id: 'a0', role: 'assistant', text: 'Take **one day** off. See [the guide](https://example.com/rest).' },
]

const mount = (options: FakeOptions = {}) =>
  Effect.gen(function* () {
    const server = fakeServer({ firstWordMs: 0, wordMs: [0, 0], history: HISTORY, ...options })
    const system = SystemCommands.pipe(Layer.provideMerge(Layer.mergeAll(Speech.Test, Documents.Test, Camera.Test)))
    const services = Layer.mergeAll(ChatServices.pipe(Layer.provideMerge(ChatClient.inProcess(server.layer))), system)
    const context = yield* Layer.build(services)
    const app = yield* NitroTest.mount(NativeChat, {}).pipe(Effect.provideContext(context as never))
    const fakes = yield* Effect.all({ speech: TestSpeech, documents: TestDocuments }).pipe(Effect.provideContext(context as never))
    yield* app.settle
    const view = app.view('native-chat-view') as FakeChatView
    return { app, server, view, speech: fakes.speech.fake, documents: fakes.documents.fake }
  })

/** Waits, a turn at a time, until `ready` holds. */
const until = (app: NitroTest.Mounted<any, any>, ready: () => boolean, turns = 300) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < turns && !ready(); turn++) yield* app.settle
    return ready()
  })

const textOf = (message: WireMessage | undefined): string =>
  (message?.blocks ?? []).map(block => ('runs' in block ? block.runs.map(run => run.t).join('') : '')).join('\n')

const byId = (view: FakeChatView, id: string) => view.shown.find(message => message.id === id)

describe('the Native chat screen', () => {
  it('opens with the history drawn by the native view', () =>
    run(
      Effect.gen(function* () {
        const { view } = yield* mount()
        expect(view.shown.map(message => message.id)).toEqual(['u0', 'a0'])
        expect(byId(view, 'a0')!.blocks).toEqual([
          {
            k: 'p',
            runs: [{ t: 'Take ' }, { t: 'one day', b: 1 }, { t: ' off. See ' }, { t: 'the guide', h: 'https://example.com/rest' }, { t: '.' }],
          },
        ])
        expect([view.showsMic, view.showsAttach, view.isStreaming]).toEqual([true, true, false])
      }),
    ))

  it('sending adds the user message and clears the composer through its prop', () =>
    run(
      Effect.gen(function* () {
        const { app, view } = yield* mount({ firstWordMs: 60_000 })
        view.typeText('Plan my week')
        yield* app.settle
        view.pressSend()
        yield* app.settle
        expect(byId(view, 'user-2')).toMatchObject({ role: 'user', status: 'done' })
        expect(textOf(byId(view, 'user-2'))).toBe('Plan my week')
        expect(view.calls.filter(call => call.op === 'setComposerText').at(-1)).toEqual({ op: 'setComposerText', text: '' })
        expect(view.composerText).toBe('')
        // The reply waits for its first word: the thinking row, and Send is Stop.
        expect(yield* until(app, () => byId(view, 'reply-1') !== undefined)).toBe(true)
        expect(byId(view, 'reply-1')!.status).toBe('waiting')
        expect(view.isStreaming).toBe(true)
      }),
    ))

  it('streams a reply into its message: one call per piece, each for that message, with growing blocks', () =>
    run(
      Effect.gen(function* () {
        const answer = 'Monday: rest.\n\nTuesday: an easy run.\n\nWednesday: strength.'
        const { app, view } = yield* mount({ answers: [answer] })
        view.typeText('Plan my week')
        view.pressSend()
        expect(yield* until(app, () => byId(view, 'reply-1')?.status === 'done')).toBe(true)
        const replyCalls = view.calls.filter(call => (call.op === 'appendToMessage' || call.op === 'setMessage') && call.id === 'reply-1')
        expect(replyCalls.length).toBeGreaterThan(5)
        expect(replyCalls.some(call => call.op === 'appendToMessage')).toBe(true)
        // The whole list went only when a message was added: the history, the user message, the reply.
        expect(view.calls.filter(call => call.op === 'setMessages').length).toBeLessThanOrEqual(4)
        // Replaying the calls, the reply never loses a block it had.
        let shown: ReadonlyArray<WireMessage> = []
        let most = 0
        for (const call of view.calls) {
          if (call.op === 'setComposerText' || call.op === 'scrollToLatest') continue
          shown = applyOps(shown, [call])
          const count = shown.find(message => message.id === 'reply-1')?.blocks.length ?? 0
          expect(count).toBeGreaterThanOrEqual(most)
          most = count
        }
        expect(textOf(byId(view, 'reply-1'))).toContain('Wednesday: strength.')
        expect(view.isStreaming).toBe(false)
      }),
    ))

  it('Stop ends the reply where it is and says so under it', () =>
    run(
      Effect.gen(function* () {
        const { app, view } = yield* mount({ firstWordMs: 60_000 })
        view.typeText('Plan my week')
        view.pressSend()
        expect(yield* until(app, () => view.isStreaming)).toBe(true)
        view.pressSend()
        expect(yield* until(app, () => byId(view, 'reply-1')?.note === 'Stopped.')).toBe(true)
        expect(view.isStreaming).toBe(false)
      }),
    ))

  it('Mic listens through the speech service and the words fill the composer', () =>
    run(
      Effect.gen(function* () {
        const { app, view, speech } = yield* mount()
        view.typeText('Note:')
        view.emit('micPressed')
        expect(yield* until(app, () => speech.isListening)).toBe(true)
        expect(view.notice).toContain('Listening')
        speech.hear('rest on')
        yield* app.settle
        expect(view.composerText).toBe('Note: rest on')
        speech.finish('rest on Sunday')
        yield* app.settle
        expect(view.composerText).toBe('Note: rest on Sunday')
        expect(view.notice).toBe('')
      }),
    ))

  it('Attach opens the document picker; the file goes with the next message', () =>
    run(
      Effect.gen(function* () {
        const { app, view, documents } = yield* mount()
        view.emit('attachPressed')
        expect(yield* until(app, () => documents.isOpen)).toBe(true)
        documents.choose('Plan.pdf', 'application/pdf', new Uint8Array(1536))
        expect(yield* until(app, () => view.notice.includes('Plan.pdf'))).toBe(true)
        view.typeText('My plan')
        view.pressSend()
        yield* app.settle
        expect(textOf(byId(view, 'user-2'))).toBe('My plan\n\nAttached: Plan.pdf (1.5 KB)')
        expect(view.notice).toBe('')
      }),
    ))

  it('Reply in a message\'s menu quotes it into the composer, before what was typed', () =>
    run(
      Effect.gen(function* () {
        const { app, view } = yield* mount()
        view.typeText('Why?')
        view.emit('contextAction', { id: 'u0', action: 'reply' })
        yield* app.settle
        expect(view.composerText).toBe('> How long should I rest?\n\nWhy?')
      }),
    ))

  it('a tapped link opens through natives.openURL', () =>
    run(
      Effect.gen(function* () {
        const { app, view } = yield* mount()
        view.emit('linkPressed', { url: 'https://example.com/rest' })
        yield* app.settle
        expect(app.phone.opened).toEqual(['https://example.com/rest'])
      }),
    ))
})
