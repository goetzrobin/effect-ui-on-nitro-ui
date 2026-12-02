/**
 * The `chatView` element: the host turns its props into the fewest calls on
 * nitro-chat-view's view (a streamed reply sends only its tail), sets the
 * composer's text only when the prop changes, and turns the view's events
 * into the element's handlers.
 */
import { UiSchema } from '@effect/ui'
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import type { ChatMessageInput, MdBlock } from 'nitro-chat-view/wire'
import * as Nitro from '../src/Nitro.ts'
import { makeHost } from '../src/NitroHost.ts'
import { type FakeChatView, type FakePhoneOptions, makeFakePhone } from '../src/testing/FakeNitro.ts'
import * as NitroTest from '../src/testing/NitroTest.ts'

const p = (key: string, text: string): MdBlock => ({ _tag: 'Paragraph', key, runs: [{ text }] })
const user: ChatMessageInput = { id: 'u0', role: 'user', status: 'done', blocks: [p('b0', 'Hi')] }

const start = (options: FakePhoneOptions = {}) => {
  const phone = makeFakePhone(options)
  const { host, root, service } = makeHost(phone, phone.root)
  const node = host.createElement('chatView', {})
  host.insertBefore(root, node, undefined)
  host.commit?.()
  const view = service.viewOf(node as never) as FakeChatView
  const set = (name: string, value: unknown) => {
    host.setProp(node, name, value)
    host.commit?.()
  }
  return { phone, view, set }
}

describe('the chatView element', () => {
  it('is nitro-chat-view\'s view, and its plain props reach it', () => {
    const { view, set } = start()
    expect(view.kind).toBe('ChatView')
    set('placeholder', 'Ask anything')
    set('showsMic', false)
    set('showsAttach', false)
    set('isStreaming', true)
    set('notice', 'Listening')
    expect([view.placeholder, view.showsMic, view.showsAttach, view.isStreaming, view.notice]).toEqual(['Ask anything', false, false, true, 'Listening'])
    // Left out again: the defaults.
    set('placeholder', undefined)
    set('showsMic', undefined)
    set('isStreaming', undefined)
    set('notice', undefined)
    expect([view.placeholder, view.showsMic, view.isStreaming, view.notice]).toEqual(['Message', true, false, ''])
  })

  it('sends the list once, then only the tail of a reply as it grows', () => {
    const { view, set } = start()
    const first = p('b0', 'Monday: rest.')
    set('messages', [user, { id: 'a0', role: 'assistant', status: 'waiting', blocks: [] }])
    set('messages', [user, { id: 'a0', role: 'assistant', status: 'streaming', blocks: [first] }])
    set('messages', [user, { id: 'a0', role: 'assistant', status: 'streaming', blocks: [first, p('b1', 'Tue')] }])
    set('messages', [user, { id: 'a0', role: 'assistant', status: 'streaming', blocks: [first, p('b1', 'Tuesday: run.')] }])
    expect(view.calls.map(call => call.op)).toEqual(['setMessages', 'setMessage', 'appendToMessage', 'appendToMessage'])
    expect(view.shown[1]!.blocks).toEqual([
      { k: 'p', runs: [{ t: 'Monday: rest.' }] },
      { k: 'p', runs: [{ t: 'Tuesday: run.' }] },
    ])
  })

  it('sets the composer text only when the prop changes', () => {
    const { view, set } = start()
    set('composerText', 'hi')
    set('composerText', 'hi')
    set('composerText', '')
    expect(view.calls).toEqual([
      { op: 'setComposerText', text: 'hi' },
      { op: 'setComposerText', text: '' },
    ])
  })

  it('sends the composer\'s attachments when the prop changes', () => {
    const { view, set } = start()
    const photo = { id: 'a1', kind: 'image' as const, name: 'IMG_1.jpg', size: 2048, uri: 'file:///tmp/IMG_1.jpg', width: 400, height: 300 }
    set('composerAttachments', [photo])
    set('composerAttachments', undefined)
    expect(view.calls).toEqual([
      { op: 'setComposerAttachments', json: JSON.stringify([{ id: 'a1', kind: 'image', name: 'IMG_1.jpg', size: 2048, uri: 'file:///tmp/IMG_1.jpg', w: 400, h: 300 }]) },
      { op: 'setComposerAttachments', json: '[]' },
    ])
    expect(view.composerAttachments).toEqual([])
  })

  it('without nitro-chat-view: a plain view, and props do nothing', () => {
    const { phone, set } = start({ chat: false })
    set('messages', [user])
    set('composerText', 'hi')
    expect(phone.views.some(view => view.kind === 'ChatView')).toBe(false)
  })
})

// EVENTS, THROUGH A COMPONENT

const Msg = UiSchema.TaggedEnum({
  Got: { name: Schema.String, detail: Schema.String },
})

const Probe = Nitro.component({
  name: 'ChatProbe',
  props: Schema.Struct({}),
  model: Schema.Struct({ log: Schema.Array(Schema.String) }),
  message: Msg,
}).make({
  init: () => ({ log: [] }),
  update: {
    Got: ($, { name, detail }) => $.evolve({ log: log => [...log, `${name}:${detail}`] }),
  },
  view: h =>
    h.chatView
      .testId('chat')
      .set({ messages: [user] })
      .on('send', ({ text }) => Msg.Got({ name: 'send', detail: text }))
      .on('changeText', ({ text }) => Msg.Got({ name: 'changeText', detail: text }))
      .on('micPressed', () => Msg.Got({ name: 'mic', detail: '' }))
      .on('attachPressed', ({ source }) => Msg.Got({ name: 'attach', detail: source }))
      .on('stopPressed', () => Msg.Got({ name: 'stop', detail: '' }))
      .on('linkPressed', ({ url }) => Msg.Got({ name: 'link', detail: url }))
      .on('contextAction', ({ id, action }) => Msg.Got({ name: 'menu', detail: `${id}/${action}` }))
      .on('scrolledAway', ({ isAtBottom }) => Msg.Got({ name: 'scrolled', detail: String(isAtBottom) }))
      .on('askAbout', ({ id, text }) => Msg.Got({ name: 'ask', detail: `${id}/${text}` }))
      .on('attachmentsPicked', ({ attachments }) => Msg.Got({ name: 'picked', detail: attachments.map(each => `${each.kind}:${each.name}:${each.width}`).join(',') }))
      .on('attachmentRemoved', ({ id }) => Msg.Got({ name: 'removed', detail: id })),
})

describe('chatView events', () => {
  it('each event from the view reaches its handler with its fields', () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const app = yield* NitroTest.mount(Probe, {})
          const view = app.view('chat') as FakeChatView
          view.typeText('hi')
          view.pressSend()
          view.emit('micPressed')
          view.emit('attachPressed', { action: 'files' })
          view.isStreaming = true
          view.pressSend()
          view.emit('linkPressed', { url: 'https://example.com' })
          view.emit('contextAction', { id: 'u0', action: 'reply' })
          view.emit('scrolledAway', { isAtBottom: false })
          view.emit('askAbout', { id: 'a0', text: 'one day' })
          view.emit('attachmentsPicked', { text: '[{"id":"p1","kind":"image","name":"IMG_1.heic","size":10,"uri":"file:///p1","w":40,"h":30}]' })
          view.emit('attachmentsPicked', { text: 'broken' })
          view.emit('attachmentRemoved', { id: 'p1' })
          yield* app.settle
          expect(app.root.model()?.log).toEqual([
            'changeText:hi',
            'send:hi',
            'mic:',
            'attach:files',
            'stop:',
            'link:https://example.com',
            'menu:u0/reply',
            'scrolled:false',
            'ask:a0/one day',
            'picked:image:IMG_1.heic:40',
            'picked:',
            'removed:p1',
          ])
        }),
      ),
    ))
})
