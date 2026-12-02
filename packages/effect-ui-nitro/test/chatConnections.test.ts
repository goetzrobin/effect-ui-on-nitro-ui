/**
 * The Chat screen joined to the other branches' parts: the shader thinking
 * indicator, speech into the composer, a picked file sent as an attachment
 * line, and the context menu on a message.
 */
import { Effect, Layer } from 'effect'
import { Camera, Documents, Speech, TestDocuments, TestSpeech } from 'nitro-system/effect'
import { describe, expect, it } from 'vitest'

import { App } from '../playground/app.ts'
import { Chat } from '../playground/chat/chat.ts'
import { ChatServices } from '../playground/chat/data.ts'
import { ChatClient, type ChatMessage } from '../playground/chat/rpc.ts'
import { type FakeOptions, fakeServer } from '../playground/chat/server.ts'
import { SystemCommands } from '../playground/system.ts'
import { FrameBudget } from '../src/FrameBudget.ts'
import type { ShaderSupport } from '../src/nitro/types.ts'
import { makeFakePhone } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const HOLD_MS = 30

const HISTORY: ReadonlyArray<ChatMessage> = [
  { id: 'u0', role: 'user', text: 'How long should I rest?' },
  { id: 'a0', role: 'assistant', text: '## Rest\n\nTake **one day** off.' },
]

interface MountOptions extends FakeOptions {
  readonly shaderSupport?: ShaderSupport
  readonly hasContextMenu?: boolean
}

/** The Chat screen with its fake server and nitro-system's fakes. */
const mountChat = (options: MountOptions = {}) =>
  Effect.gen(function* () {
    const { shaderSupport, hasContextMenu, ...serverOptions } = options
    const server = fakeServer({ firstWordMs: 0, wordMs: [0, 0], ...serverOptions })
    const system = SystemCommands.pipe(Layer.provideMerge(Layer.mergeAll(Speech.Test, Documents.Test, Camera.Test)))
    const services = Layer.mergeAll(ChatServices.pipe(Layer.provideMerge(ChatClient.inProcess(server.layer))), system)
    const context = yield* Layer.build(services)
    const app = yield* NitroTest.mount(Chat, {
      bottomInset: 34,
      holdMs: HOLD_MS,
      ...(shaderSupport === undefined ? {} : { shaderSupport }),
      ...(hasContextMenu === undefined ? {} : { hasContextMenu }),
    }).pipe(Effect.provideContext(context as never))
    const fakes = yield* Effect.all({ speech: TestSpeech, documents: TestDocuments }).pipe(Effect.provideContext(context as never))
    yield* app.settle
    return { app, server, speech: fakes.speech.fake, documents: fakes.documents.fake }
  })

const wait = (ms: number) => Effect.promise(() => new Promise<void>(done => setTimeout(done, ms)))

/** Waits, a turn at a time, until `ready` holds. */
const until = (app: NitroTest.Mounted<any, any>, ready: () => boolean, turns = 200) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < turns && !ready(); turn++) yield* app.settle
    return ready()
  })

const sendText = (app: NitroTest.Mounted<any, any>, text: string) =>
  Effect.gen(function* () {
    yield* app.type('composer-field', text)
    yield* app.press('composer-send')
  })

describe('the thinking indicator in Chat', () => {
  it('is the thinking shader when the phone has the shader view', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ shaderSupport: 'gpu', firstWordMs: 60_000 })
        yield* sendText(app, 'Plan my week')
        expect(app.has('thinking-reply-1')).toBe(true)
        const bar = app.view('thinking-reply-1-bar')
        expect(bar.kind).toBe('ShaderView')
        expect(bar.shader).toBe('thinking')
        // Not the dots.
        expect(app.has('thinking-reply-1-0')).toBe(false)
      }),
    ))

  it('is the shader on a phone that draws it plainly too, since it still keeps its own clock', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ shaderSupport: 'plain', firstWordMs: 60_000 })
        yield* sendText(app, 'Plan my week')
        expect(app.view('thinking-reply-1-bar').shader).toBe('thinking')
      }),
    ))

  it('falls back to the three dots without the shader view', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ shaderSupport: 'none', firstWordMs: 60_000 })
        yield* sendText(app, 'Plan my week')
        expect(app.has('thinking-reply-1-0')).toBe(true)
        expect(app.has('thinking-reply-1-bar')).toBe(false)
      }),
    ))

  it('the app hands Chat the phone\'s shader support', () =>
    run(
      Effect.gen(function* () {
        const phone = makeFakePhone()
        const server = fakeServer({ firstWordMs: 60_000, wordMs: [0, 0] })
        const services = Layer.mergeAll(
          FrameBudget.layer(phone, { budgetMs: 6 }),
          ChatServices.pipe(Layer.provideMerge(ChatClient.inProcess(server.layer))),
        )
        const context = yield* Layer.build(services)
        const app = yield* NitroTest.mount(
          App,
          { glassSupported: false, hasSheets: true, topInset: 0, shaderSupport: 'gpu', seed: 1 },
          { phone },
        ).pipe(Effect.provideContext(context as never))
        yield* app.press('menu-Chat')
        yield* app.settle
        yield* sendText(app, 'Plan my week')
        expect(app.view('thinking-reply-1-bar').shader).toBe('thinking')
      }),
    ))
})

describe('speech in the Chat composer', () => {
  it('fills the field as the person speaks; the final text stays and is not sent', () =>
    run(
      Effect.gen(function* () {
        const { app, speech, server } = yield* mountChat()
        expect(app.text('composer-mic-label')).toBe('Mic')
        yield* app.press('composer-mic')
        expect(yield* until(app, () => speech.isListening)).toBe(true)
        expect(app.text('chat-notice')).toBe('Listening. Press Mic again to stop.')
        speech.hear('how do')
        yield* app.settle
        expect(app.view('composer-field').text).toBe('how do')
        speech.hear('how do I recover')
        yield* app.settle
        expect(app.view('composer-field').text).toBe('how do I recover')
        speech.finish('How do I recover?')
        yield* app.settle
        expect(app.view('composer-field').text).toBe('How do I recover?')
        expect(app.has('chat-notice')).toBe(false)
        // Nothing was sent: the person sends it.
        expect(app.has('chat-empty')).toBe(true)
        expect(server.stats.words).toBe(0)
        yield* app.press('composer-send')
        expect(yield* until(app, () => app.has('text-user-0'))).toBe(true)
        expect(app.text('text-user-0')).toBe('How do I recover?')
      }),
    ))

  it('a second press stops listening, and keeps what was typed before', () =>
    run(
      Effect.gen(function* () {
        const { app, speech } = yield* mountChat()
        yield* app.type('composer-field', 'Question:')
        yield* app.press('composer-mic')
        expect(yield* until(app, () => speech.isListening)).toBe(true)
        speech.hear('sleep')
        yield* app.settle
        expect(app.view('composer-field').text).toBe('Question: sleep')
        yield* app.press('composer-mic')
        expect(speech.stops).toBe(1)
        speech.finish('sleep enough')
        yield* app.settle
        expect(app.view('composer-field').text).toBe('Question: sleep enough')
        expect(app.text('composer-mic-label')).toBe('Mic')
      }),
    ))

  it('says so when the microphone is refused', () =>
    run(
      Effect.gen(function* () {
        const { app, speech } = yield* mountChat()
        speech.permission = 'denied'
        yield* app.press('composer-mic')
        expect(yield* until(app, () => app.has('chat-notice') && app.text('chat-notice') === 'The microphone is denied.')).toBe(true)
        expect(speech.starts).toBe(0)
      }),
    ))

  it('sending while listening ends the session, so no late words come back', () =>
    run(
      Effect.gen(function* () {
        const { app, speech } = yield* mountChat()
        yield* app.press('composer-mic')
        expect(yield* until(app, () => speech.isListening)).toBe(true)
        speech.hear('rest days')
        yield* app.settle
        yield* app.press('composer-send')
        yield* app.settle
        expect(speech.cancels).toBe(1)
        expect(app.view('composer-field').text).toBe('')
      }),
    ))
})

describe('a file in the Chat composer', () => {
  it('shows the picked file as a chip, and the sent message carries it', () =>
    run(
      Effect.gen(function* () {
        const { app, documents } = yield* mountChat({ answers: ['Thanks.'] })
        yield* app.press('composer-attach')
        expect(documents.isOpen).toBe(true)
        documents.choose('Plan.pdf', 'application/pdf', new Uint8Array(1536))
        expect(yield* until(app, () => app.has('composer-attachment'))).toBe(true)
        expect(app.text('composer-attachment-name')).toBe('Plan.pdf, 1.5 KB')
        yield* sendText(app, 'Here is my plan')
        expect(yield* until(app, () => app.has('text-user-0'))).toBe(true)
        expect(app.text('text-user-0')).toBe('Here is my plan\n\nAttached: Plan.pdf (1.5 KB)')
        expect(app.has('composer-attachment')).toBe(false)
        // The fake server says it has the file.
        expect(yield* until(app, () => app.has('md-reply-1-b0') && app.has('composer-send'))).toBe(true)
        expect(app.view('md-reply-1-b0').allText().join('')).toContain('Plan.pdf')
      }),
    ))

  it('a file alone can be sent; Remove takes it off; a cancel changes nothing', () =>
    run(
      Effect.gen(function* () {
        const { app, documents } = yield* mountChat()
        yield* app.press('composer-attach')
        documents.cancel()
        yield* app.settle
        expect(app.has('composer-attachment')).toBe(false)
        yield* app.press('composer-attach')
        documents.choose('notes.txt', 'text/plain', new Uint8Array(20))
        expect(yield* until(app, () => app.has('composer-attachment'))).toBe(true)
        yield* app.press('composer-attachment-remove')
        expect(app.has('composer-attachment')).toBe(false)
        yield* app.press('composer-attach')
        documents.choose('notes.txt', 'text/plain', new Uint8Array(20))
        expect(yield* until(app, () => app.has('composer-attachment'))).toBe(true)
        yield* app.press('composer-send')
        expect(yield* until(app, () => app.has('text-user-0'))).toBe(true)
        expect(app.text('text-user-0')).toBe('Attached: notes.txt (20 bytes)')
      }),
    ))
})

describe('the context menu on a message', () => {
  it('has Select and Reply; Reply quotes the message into the composer', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY, hasContextMenu: true })
        const row = app.view('row-a0')
        expect(row.menu?.actions.map(action => action.title)).toEqual(['Select', 'Reply'])
        yield* app.type('composer-field', 'And then?')
        yield* app.chooseContextAction('row-a0', 'reply')
        expect(app.view('composer-field').text).toBe('> ## Rest\n> \n> Take **one day** off.\n\nAnd then?')
      }),
    ))

  it('Select gives the message a border, and the menu then offers Deselect', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY, hasContextMenu: true })
        yield* app.chooseContextAction('row-u0', 'select')
        expect(app.view('bubble-u0').borderWidth).toBe(2)
        expect(app.view('row-u0').menu?.actions.map(action => action.title)).toEqual(['Deselect', 'Reply'])
        yield* app.chooseContextAction('row-u0', 'select')
        expect(app.view('bubble-u0').borderWidth).toBe(0)
      }),
    ))

  it('with the menu, holding a message does not also select it', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY, hasContextMenu: true })
        const row = app.view('row-u0')
        app.phone.touch(row, 'down')
        yield* app.settle
        yield* wait(HOLD_MS * 3)
        yield* app.settle
        app.phone.touch(row, 'up')
        yield* app.settle
        expect(app.view('bubble-u0').borderWidth).toBe(0)
      }),
    ))

  it('without the menu (no nitro-system), there is none, and holding still selects', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY })
        expect(app.view('row-u0').menu).toBeUndefined()
        const row = app.view('row-u0')
        app.phone.touch(row, 'down')
        yield* app.settle
        yield* wait(HOLD_MS * 3)
        yield* app.settle
        expect(app.view('bubble-u0').borderWidth).toBe(2)
      }),
    ))
})
