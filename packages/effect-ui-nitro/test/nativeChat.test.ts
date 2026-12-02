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

/** A conversation taller than the fake phone, so the list can scroll. */
const LONG_HISTORY: ReadonlyArray<ChatMessage> = Array.from({ length: 8 }, (_, n): Array<ChatMessage> => [
  { id: `u${n}`, role: 'user', text: `Question ${n}` },
  { id: `a${n}`, role: 'assistant', text: `Answer ${n}: ${'rest and train in turn, '.repeat(6)}` },
]).flat()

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
          if (call.op === 'setComposerText' || call.op === 'setComposerAttachments' || call.op === 'scrollToLatest') continue
          shown = applyOps(shown, [call])
          const count = shown.find(message => message.id === 'reply-1')?.blocks.length ?? 0
          expect(count).toBeGreaterThanOrEqual(most)
          most = count
        }
        expect(textOf(byId(view, 'reply-1'))).toContain('Wednesday: strength.')
        expect(view.isStreaming).toBe(false)
      }),
    ))

  it('after Send the latest button stays hidden while reply room shows, and shows only past 120 points', () =>
    run(
      Effect.gen(function* () {
        const { app, view } = yield* mount({ firstWordMs: 60_000, history: LONG_HISTORY })
        const scroll = view.scroll
        expect(scroll.latestShown).toBe(false)
        view.typeText('Plan my week')
        view.pressSend()
        yield* app.settle
        // The sent message scrolls to the top: never shown on the way.
        expect(scroll.pinnedId).toBe('user-16')
        expect(scroll.isSendScrolling).toBe(true)
        expect(scroll.latestShown).toBe(false)
        scroll.finishScrollAnimation()
        // Landed: the room under the message counts as the latest content.
        expect(scroll.room).toBeGreaterThan(200)
        expect(scroll.screenTopOf('user-16')).toBe(scroll.insetTop)
        expect(scroll.latestShown).toBe(false)
        expect(yield* until(app, () => byId(view, 'reply-1') !== undefined)).toBe(true)
        expect(scroll.latestShown).toBe(false)
        // A finger scrolls up: 100 points is not enough, 130 is.
        scroll.drag(-100)
        expect(scroll.latestShown).toBe(false)
        scroll.drag(-30)
        expect(scroll.latestShown).toBe(true)
        // Back down to 60 points away: still shown; to 35: hidden.
        scroll.drag(70)
        expect(scroll.latestShown).toBe(true)
        scroll.drag(25)
        expect(scroll.latestShown).toBe(false)
      }),
    ))

  it('as the reply streams, the room shrinks by exactly what the reply grows and the sent message stays still', () =>
    run(
      Effect.gen(function* () {
        const answer = Array.from({ length: 30 }, (_, n) => `Point ${n}: keep the easy days easy and the hard days hard.`).join('\n\n')
        const { app, view } = yield* mount({ answers: [answer] })
        const scroll = view.scroll
        view.typeText('Plan my week')
        view.pressSend()
        expect(yield* until(app, () => scroll.isSendScrolling)).toBe(true)
        scroll.finishScrollAnimation()
        const landed = scroll.frames.length - 1
        expect(yield* until(app, () => byId(view, 'reply-1')?.status === 'done')).toBe(true)
        const frames = scroll.frames.slice(landed).filter(frame => frame.pinnedTop !== undefined && frame.heights['reply-1'] !== undefined)
        expect(frames.length).toBeGreaterThan(10)
        let checked = 0
        let used = false
        for (let at = 1; at < frames.length; at++) {
          const before = frames[at - 1]!
          const after = frames[at]!
          const growth = after.heights['reply-1']! - before.heights['reply-1']!
          if (growth <= before.room) {
            expect(before.room - after.room).toBe(growth)
            checked++
          } else used = true
          // The sent message's place on screen never changes.
          expect(after.pinnedTop! - after.offset).toBe(scroll.insetTop)
        }
        expect(checked).toBeGreaterThan(5)
        // The reply outgrew the room and carried on below.
        expect(used).toBe(true)
        expect(frames.at(-1)!.room).toBe(0)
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

  it('Files in the attach menu opens the document picker; the file waits over the composer and goes with the next message', () =>
    run(
      Effect.gen(function* () {
        const { app, view, documents } = yield* mount()
        view.pressAttachFiles()
        expect(yield* until(app, () => documents.isOpen)).toBe(true)
        documents.choose('Plan.pdf', 'application/pdf', new Uint8Array(1536))
        expect(yield* until(app, () => view.composerAttachments.length === 1)).toBe(true)
        expect(view.composerAttachments[0]).toMatchObject({ kind: 'file', name: 'Plan.pdf', size: 1536 })
        view.typeText('My plan')
        view.pressSend()
        yield* app.settle
        expect(textOf(byId(view, 'user-2'))).toBe('My plan')
        expect(byId(view, 'user-2')!.att?.map(each => [each.kind, each.name, each.size])).toEqual([['file', 'Plan.pdf', 1536]])
        expect(view.composerAttachments).toEqual([])
      }),
    ))

  it('attachments flow from the pickers to the composer, to the user message, to the server\'s reply', () =>
    run(
      Effect.gen(function* () {
        const { app, view, documents, server } = yield* mount()
        view.pickPhotos([
          { name: 'IMG_1.heic', size: 2_400_000, width: 4032, height: 3024 },
          { name: 'IMG_2.heic', size: 1_900_000, width: 3024, height: 4032 },
        ])
        yield* app.settle
        expect(view.composerAttachments.map(each => each.name)).toEqual(['IMG_1.heic', 'IMG_2.heic'])
        view.pressAttachFiles()
        expect(yield* until(app, () => documents.isOpen)).toBe(true)
        documents.choose('Plan.pdf', 'application/pdf', new Uint8Array(1536))
        expect(yield* until(app, () => view.composerAttachments.length === 3)).toBe(true)
        // The remove button on the second photo.
        view.removeAttachment(view.composerAttachments[1]!.id)
        yield* app.settle
        expect(view.composerAttachments.map(each => each.name)).toEqual(['IMG_1.heic', 'Plan.pdf'])
        // Attachments alone can be sent.
        view.pressSend()
        yield* app.settle
        const sent = byId(view, 'user-2')!
        expect(sent.blocks).toEqual([])
        expect(sent.att?.map(each => [each.kind, each.name])).toEqual([
          ['image', 'IMG_1.heic'],
          ['file', 'Plan.pdf'],
        ])
        expect(sent.att?.[0]).toMatchObject({ w: 4032, h: 3024, uri: 'file:///tmp/NitroChatAttachments/IMG_1.heic' })
        expect(view.composerAttachments).toEqual([])
        expect(yield* until(app, () => byId(view, 'reply-1')?.status === 'done')).toBe(true)
        expect(textOf(byId(view, 'reply-1'))).toContain('I have your file IMG_1.heic and Plan.pdf.')
        expect(server.stats.finished).toBe(1)
      }),
    ))

  it('Retry runs the last turn again against the fake server, in place of the old reply', () =>
    run(
      Effect.gen(function* () {
        const { app, view } = yield* mount({ answers: ['First answer.', 'Second answer.'] })
        view.typeText('Plan my week')
        view.pressSend()
        expect(yield* until(app, () => byId(view, 'reply-1')?.status === 'done')).toBe(true)
        view.messageAction('reply-1', 'good')
        yield* app.settle
        view.messageAction('reply-1', 'retry')
        expect(yield* until(app, () => byId(view, 'reply-2')?.status === 'done')).toBe(true)
        expect(view.shown.map(message => message.id)).toEqual(['u0', 'a0', 'user-2', 'reply-2'])
        expect(textOf(byId(view, 'reply-2'))).toBe('Second answer.')
        expect(byId(view, 'reply-2')!.fb).toBeUndefined()
        // Only the last reply can be tried again.
        view.messageAction('a0', 'retry')
        yield* app.settle
        expect(view.shown.map(message => message.id)).toEqual(['u0', 'a0', 'user-2', 'reply-2'])
        expect(view.notice).toBe('Only the latest reply can be tried again.')
      }),
    ))

  it('Good and Bad are recorded and shown on the reply; pressing the chosen one again clears it', () =>
    run(
      Effect.gen(function* () {
        const { app, view } = yield* mount()
        view.messageAction('a0', 'good')
        yield* app.settle
        expect(byId(view, 'a0')!.fb).toBe('good')
        expect(app.root.model()?.feedback).toEqual({ a0: 'good' })
        view.messageAction('a0', 'bad')
        yield* app.settle
        expect(byId(view, 'a0')!.fb).toBe('bad')
        view.messageAction('a0', 'bad')
        yield* app.settle
        expect(byId(view, 'a0')!.fb).toBeUndefined()
        expect(app.root.model()?.feedback).toEqual({})
        // Copy and Share are done natively: nothing changes.
        view.typeText('Draft')
        view.messageAction('a0', 'copy')
        view.messageAction('a0', 'share')
        yield* app.settle
        expect(view.composerText).toBe('Draft')
      }),
    ))

  it('Edit puts a user message back in the composer', () =>
    run(
      Effect.gen(function* () {
        const { app, view } = yield* mount()
        view.typeText('something else')
        view.messageAction('u0', 'edit')
        yield* app.settle
        expect(view.composerText).toBe('How long should I rest?')
      }),
    ))

  it('Ask Sam about this quotes the selected text into the composer, before what was typed', () =>
    run(
      Effect.gen(function* () {
        const { app, view } = yield* mount()
        view.typeText('Why?')
        view.askAbout('a0', 'one day\noff')
        yield* app.settle
        expect(view.composerText).toBe('> one day\n> off\n\nWhy?')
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
