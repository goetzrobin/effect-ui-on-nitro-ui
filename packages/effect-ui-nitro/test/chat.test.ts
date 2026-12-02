/**
 * The Chat screen on the fake phone, with the in-app fake server reached
 * through Effect RPC.
 */
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import { Chat } from '../playground/chat/chat.ts'
import { ChatServices } from '../playground/chat/data.ts'
import { stats } from '../playground/chat/markdownView.ts'
import { ChatClient, type ChatMessage } from '../playground/chat/rpc.ts'
import { type FakeOptions, fakeServer, wordsOf } from '../playground/chat/server.ts'
import { fakeLayout } from '../src/testing/FakeLayout.ts'
import type { FakeView } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const run = <A>(effect: Effect.Effect<A, never, any>): Promise<A> => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A>)

const HOLD_MS = 30

const HISTORY: ReadonlyArray<ChatMessage> = [
  { id: 'u0', role: 'user', text: 'How long should I rest?' },
  { id: 'a0', role: 'assistant', text: '## Rest\n\nTake **one day** off.' },
]

/** The Chat screen on a fake phone, with its own fake server. */
const mountChat = (options: FakeOptions = {}) =>
  Effect.gen(function* () {
    const server = fakeServer({ firstWordMs: 0, wordMs: [0, 0], ...options })
    const services = ChatServices.pipe(Layer.provideMerge(ChatClient.inProcess(server.layer)))
    const context = yield* Layer.build(services)
    const app = yield* NitroTest.mount(Chat, { bottomInset: 34, holdMs: HOLD_MS }).pipe(Effect.provideContext(context as never))
    // The history query answers after the first draw.
    yield* app.settle
    return { app, server }
  })

const wait = (ms: number) => Effect.promise(() => new Promise<void>(done => setTimeout(done, ms)))

/** Waits, a turn at a time, until `ready` holds. */
const until = (app: NitroTest.Mounted<any, any>, ready: () => boolean, turns = 200) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < turns && !ready(); turn++) yield* app.settle
    return ready()
  })

const rowIds = (list: FakeView) => list.snapshot.map(item => item.id)

const sendText = (app: NitroTest.Mounted<any, any>, text: string) =>
  Effect.gen(function* () {
    yield* app.type('composer-field', text)
    yield* app.press('composer-send')
  })

describe('the Chat screen', () => {
  it('loads the history into the native list, with the reply drawn as markdown', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY })
        expect(rowIds(app.view('chat-list'))).toEqual(['u0', 'a0'])
        expect(app.text('text-u0')).toBe('How long should I rest?')
        expect(app.text('md-a0-b0')).toBe('Rest')
        // A paragraph with bold in it is a row of word labels.
        expect(app.view('md-a0-b1').children.map(label => label.text)).toEqual(['Take ', 'one ', 'day ', 'off.'])
        expect(app.view('md-a0-b1').children[1]!.fontWeight).toBe('semibold')
      }),
    ))

  it('says so when there is nothing yet', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat()
        expect(app.text('chat-empty')).toBe('Ask about training, recovery or the week ahead.')
      }),
    ))

  it('send clears the field and shows the message at once, then thinking dots until the first word', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY, firstWordMs: 150, answers: ['Sure thing.'] })
        yield* sendText(app, 'Plan my week')
        const field = app.view('composer-field')
        expect(field.text).toBe('')
        expect(app.phone.log).toContain(`#${field.id} TextInput.setText("")`)
        const list = app.view('chat-list')
        expect(rowIds(list)).toEqual(['u0', 'a0', 'user-2', 'reply-1'])
        expect(app.text('text-user-2')).toBe('Plan my week')
        expect(app.has('thinking-reply-1')).toBe(true)
        // The button is Stop while the reply comes.
        expect(app.has('composer-stop')).toBe(true)
        expect(yield* until(app, () => app.has('md-reply-1'))).toBe(true)
        expect(app.has('thinking-reply-1')).toBe(false)
        expect(yield* until(app, () => app.has('composer-send'))).toBe(true)
        expect(app.text('md-reply-1')).toBe('Sure thing.')
      }),
    ))

  it('does not send an empty message', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY })
        yield* sendText(app, '   ')
        expect(rowIds(app.view('chat-list'))).toEqual(['u0', 'a0'])
      }),
    ))

  it('draws only the last block again as each word arrives', () =>
    run(
      Effect.gen(function* () {
        const answer = 'First **block** here.\n\n- one\n- two\n\nLast block with `code` and more words.'
        const { app } = yield* mountChat({ wordMs: [2, 2], answers: [answer] })
        stats.drawn.length = 0
        yield* sendText(app, 'Go')
        expect(yield* until(app, () => app.has('composer-send') && app.has('md-reply-1'), 400)).toBe(true)
        const drawn = stats.drawn.filter(id => id.startsWith('md-reply-1-'))
        // Each block is drawn while it is the last one, and once more as it settles; never after.
        const lastDraw = (key: string) => drawn.lastIndexOf(`md-reply-1-${key}`)
        const firstDraw = (key: string) => drawn.indexOf(`md-reply-1-${key}`)
        expect(lastDraw('b0')).toBeLessThan(firstDraw('b2'))
        expect(lastDraw('b1')).toBeLessThan(firstDraw('b2') + 2)
        // Far fewer draws than words times blocks.
        expect(drawn.length).toBeLessThan(wordsOf(answer).length * 2)
        expect(app.text('md-reply-1')).toBe('First block here.•one•twoLast block with code and more words.')
      }),
    ))

  it('does not set the text of labels in earlier blocks while later words arrive', () =>
    run(
      Effect.gen(function* () {
        const answer = 'Settled paragraph.\n\nGrowing paragraph with many words to stream in one at a time.'
        const { app } = yield* mountChat({ wordMs: [2, 2], answers: [answer] })
        yield* sendText(app, 'Go')
        expect(yield* until(app, () => app.has('md-reply-1-b1'))).toBe(true)
        const settled = app.view('md-reply-1-b0')
        const from = app.phone.log.length
        expect(yield* until(app, () => app.has('composer-send'), 400)).toBe(true)
        const touched = app.phone.log.slice(from).filter(line => line.startsWith(`#${settled.id} `))
        expect(touched).toEqual([])
        expect(app.text('md-reply-1-b1')).toBe('Growing paragraph with many words to stream in one at a time.')
      }),
    ))

  it('Stop interrupts the reply on the server and keeps what came', () =>
    run(
      Effect.gen(function* () {
        const { app, server } = yield* mountChat({ wordMs: [15, 15], answers: ['one two three four five six seven eight nine ten'] })
        yield* sendText(app, 'Go')
        expect(yield* until(app, () => server.stats.words >= 2)).toBe(true)
        yield* app.press('composer-stop')
        yield* wait(60)
        yield* app.settle
        expect(server.stats.interrupted).toBe(1)
        expect(server.stats.words).toBeLessThan(10)
        expect(app.text('note-reply-1')).toBe('Stopped.')
        expect(app.has('composer-send')).toBe(true)
        // The history is read again, with the part that was sent saved.
        expect(app.text('md-reply-1')).toBe('one two three four five six seven eight nine ten'.split(' ').slice(0, server.stats.words).join(' '))
      }),
    ))
})

describe('following new content', () => {
  it('anchors the newest message at the bottom, and moves the anchor to the reply', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY, answers: ['Okay.'] })
        const list = app.view('chat-list')
        expect(list.anchor).toBe('a0@1')
        yield* sendText(app, 'Next')
        expect(list.anchor).toBe('reply-1@1')
      }),
    ))

  it('stops while a finger is on the conversation and after, until Latest', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY })
        const list = app.view('chat-list')
        expect(app.has('chat-latest')).toBe(false)
        app.phone.touch(app.view('row-a0'), 'down')
        yield* app.settle
        expect(list.anchor).toBeUndefined()
        app.phone.touch(app.view('row-a0'), 'up')
        yield* app.settle
        expect(list.anchor).toBeUndefined()
        yield* app.press('chat-latest')
        expect(list.anchor).toBe('a0@1')
        expect(app.has('chat-latest')).toBe(false)
      }),
    ))

  it('does not follow a reply that streams in after the person scrolled away', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY, firstWordMs: 40, answers: ['A long answer.'] })
        yield* sendText(app, 'Go')
        const list = app.view('chat-list')
        app.phone.touch(app.view('row-u0'), 'down')
        list.drag()
        app.phone.touch(app.view('row-u0'), 'up')
        expect(yield* until(app, () => app.has('composer-send'), 400)).toBe(true)
        expect(list.anchor).toBeUndefined()
      }),
    ))

  it('starts again when the person sends, even after a drag on the same newest row', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY, answers: ['Yes.'] })
        const list = app.view('chat-list')
        app.phone.touch(app.view('row-a0'), 'down')
        app.phone.touch(app.view('row-a0'), 'up')
        yield* app.settle
        yield* sendText(app, 'More')
        expect(list.anchor).toBe('reply-1@1')
      }),
    ))
})

describe('message actions', () => {
  it('a finger held on a message selects it, and held again lets it go', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY })
        const hold = Effect.gen(function* () {
          app.phone.touch(app.view('row-a0'), 'down')
          yield* wait(HOLD_MS + 20)
          yield* app.settle
          app.phone.touch(app.view('row-a0'), 'up')
          yield* app.settle
        })
        yield* hold
        expect(app.view('bubble-a0').borderWidth).toBe(2)
        yield* hold
        expect(app.view('bubble-a0').borderWidth).toBe(0)
      }),
    ))

  it('a short touch does not select, and the bubble looks pressed only while the finger is down', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY })
        app.phone.touch(app.view('row-a0'), 'down')
        yield* app.settle
        expect(app.view('bubble-a0').opacity).toBe(0.8)
        app.phone.touch(app.view('row-a0'), 'up')
        yield* wait(HOLD_MS + 20)
        yield* app.settle
        expect(app.view('bubble-a0').opacity).toBe(1)
        expect(app.view('bubble-a0').borderWidth).toBe(0)
      }),
    ))

  it('a link opens through the host', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({
          history: [{ id: 'a0', role: 'assistant', text: 'Read [the guide](https://example.org/g) first.' }],
        })
        const link = app.view('md-a0-b0').children.find(label => label.text === 'the ')!
        app.phone.tap(link)
        yield* app.settle
        expect(app.phone.opened).toEqual(['https://example.org/g'])
      }),
    ))
})

describe('the composer and the keyboard', () => {
  const bottomPadding = (view: FakeView) => fakeLayout().node(view.layoutNodePtr).values['Padding:3']

  it('sits on the keyboard: the bottom padding follows the inset as the keyboard moves', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY })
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

  it('is a glass view with a multiline field', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat()
        expect(app.view('composer').kind).toBe('GlassView')
        expect(app.view('composer-field').multiline).toBe(true)
      }),
    ))
})

describe('the thinking dots', () => {
  it('fade in turn, on every frame, with no draw', () =>
    run(
      Effect.gen(function* () {
        const { app } = yield* mountChat({ history: HISTORY, firstWordMs: 10_000 })
        yield* sendText(app, 'Go')
        const dots = [0, 1, 2].map(index => app.view(`thinking-reply-1-${index}`))
        const commits = app.handle.stats.commits
        app.phone.frame(16)
        const first = dots.map(dot => dot.opacity)
        app.phone.frame(300)
        const later = dots.map(dot => dot.opacity)
        expect(new Set(first).size).toBe(3)
        expect(later).not.toEqual(first)
        expect(app.handle.stats.commits).toBe(commits)
      }),
    ))
})
