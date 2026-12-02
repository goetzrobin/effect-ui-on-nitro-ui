/**
 * The wire between JavaScript and the native chat view: messages as
 * compact JSON, and the plan that turns a new list of messages into the
 * fewest calls on the view.
 *
 * `applyOps` is what the native side does with the calls, written once in
 * TypeScript: the fake view in effect-ui-nitro uses it too, and the
 * Swift and Kotlin decoders are checked against the same keys in
 * `sources.test.ts`.
 */
import { describe, expect, it } from 'vitest'

import {
  applyOps,
  type ChatMessageInput,
  type MdBlock,
  planChat,
  readPickedAttachments,
  toWireBlock,
  toWireMessage,
  type WireMessage,
} from '../src/wire.ts'

const p = (key: string, text: string): MdBlock => ({ _tag: 'Paragraph', key, runs: [{ text }] })

const message = (id: string, blocks: ReadonlyArray<MdBlock>, extra: Partial<ChatMessageInput> = {}): ChatMessageInput => ({
  id,
  role: 'assistant',
  status: 'done',
  blocks,
  ...extra,
})

describe('toWireBlock', () => {
  it('writes runs with one-letter marks and leaves out marks that are off', () => {
    const block: MdBlock = {
      _tag: 'Paragraph',
      key: 'b0',
      runs: [{ text: 'Rest ' }, { text: 'one day', bold: true }, { text: ' and ', italic: true }, { text: 'sleep()', code: true }, { text: 'here', href: 'https://a.b' }],
    }
    expect(toWireBlock(block)).toEqual({
      k: 'p',
      runs: [{ t: 'Rest ' }, { t: 'one day', b: 1 }, { t: ' and ', i: 1 }, { t: 'sleep()', c: 1 }, { t: 'here', h: 'https://a.b' }],
    })
  })

  it('keeps a link whose address is still streaming as an empty href', () => {
    const block: MdBlock = { _tag: 'Paragraph', key: 'b0', runs: [{ text: 'here', href: '' }] }
    expect(toWireBlock(block)).toEqual({ k: 'p', runs: [{ t: 'here', h: '' }] })
  })

  it('writes headings, code, rules, and lists and quotes with blocks inside', () => {
    const list: MdBlock = {
      _tag: 'List',
      key: 'b1',
      ordered: true,
      start: 3,
      items: [[p('b1.0.0', 'one')], [p('b1.1.0', 'two'), { _tag: 'List', key: 'b1.1.1', ordered: false, start: 1, items: [[p('x', 'inner')]] }]],
    }
    expect(toWireBlock({ _tag: 'Heading', key: 'b0', level: 2, runs: [{ text: 'Rest' }] })).toEqual({ k: 'h', level: 2, runs: [{ t: 'Rest' }] })
    expect(toWireBlock({ _tag: 'Code', key: 'b2', lang: 'ts', code: 'let a = 1', isClosed: false })).toEqual({ k: 'code', lang: 'ts', code: 'let a = 1' })
    expect(toWireBlock({ _tag: 'Rule', key: 'b3' })).toEqual({ k: 'rule' })
    expect(toWireBlock({ _tag: 'Quote', key: 'b4', blocks: [p('b4.0', 'said')] })).toEqual({ k: 'quote', blocks: [{ k: 'p', runs: [{ t: 'said' }] }] })
    expect(toWireBlock(list)).toEqual({
      k: 'list',
      ordered: true,
      start: 3,
      items: [
        [{ k: 'p', runs: [{ t: 'one' }] }],
        [{ k: 'p', runs: [{ t: 'two' }] }, { k: 'list', ordered: false, start: 1, items: [[{ k: 'p', runs: [{ t: 'inner' }] }]] }],
      ],
    })
  })

  it('converts a block object once', () => {
    const block = p('b0', 'same')
    expect(toWireBlock(block)).toBe(toWireBlock(block))
  })
})

describe('toWireMessage', () => {
  it('fills in an empty note', () => {
    expect(toWireMessage(message('a', [p('b0', 'hi')], { status: 'streaming' }))).toEqual({
      id: 'a',
      role: 'assistant',
      status: 'streaming',
      note: '',
      blocks: [{ k: 'p', runs: [{ t: 'hi' }] }],
    })
  })
})

describe('planChat', () => {
  const u0 = message('u0', [p('b0', 'Hi')], { role: 'user' })
  const a0 = message('a0', [p('b0', 'Hello')])

  it('sends every message the first time', () => {
    const ops = planChat(undefined, [u0, a0])
    expect(ops).toEqual([{ op: 'setMessages', json: JSON.stringify([toWireMessage(u0), toWireMessage(a0)]) }])
  })

  it('sends nothing when no message changed', () => {
    expect(planChat([u0, a0], [u0, a0])).toEqual([])
  })

  it('sends the whole list when a message is added', () => {
    const u1 = message('u1', [p('b0', 'More')], { role: 'user' })
    const ops = planChat([u0, a0], [u0, a0, u1])
    expect(ops.map(op => op.op)).toEqual(['setMessages'])
  })

  it('sends only the tail of a message that grew, keeping blocks that are the same objects', () => {
    const first = p('b0', 'Rest.')
    const before = message('a1', [first, p('b1', 'Then')], { status: 'streaming' })
    const after = message('a1', [first, p('b1', 'Then walk'), p('b2', 'x')], { status: 'streaming' })
    const ops = planChat([u0, before], [u0, after])
    expect(ops).toEqual([
      { op: 'appendToMessage', id: 'a1', json: JSON.stringify({ keep: 1, blocks: [toWireBlock(after.blocks[1]!), toWireBlock(after.blocks[2]!)] }) },
    ])
  })

  it('sends the whole message when its status changes, or no block is kept', () => {
    const waiting = message('a1', [], { status: 'waiting' })
    const streaming = message('a1', [p('b0', 'Rest')], { status: 'streaming' })
    const rewritten = message('a1', [p('b0', 'Rest.')], { status: 'streaming' })
    expect(planChat([u0, waiting], [u0, streaming])).toEqual([{ op: 'setMessage', id: 'a1', json: JSON.stringify(toWireMessage(streaming)) }])
    expect(planChat([u0, streaming], [u0, rewritten])).toEqual([{ op: 'setMessage', id: 'a1', json: JSON.stringify(toWireMessage(rewritten)) }])
  })

  it('sends a changed note as a whole message', () => {
    const done = message('a1', [p('b0', 'Rest')], { status: 'done' })
    const noted = { ...done, note: 'Stopped.' }
    expect(planChat([done], [noted]).map(op => op.op)).toEqual(['setMessage'])
  })
})

describe('applyOps, the native side in TypeScript', () => {
  it('ends with exactly the wire of the last list, over a streamed reply', () => {
    const user = message('u0', [p('b0', 'Plan my week')], { role: 'user' })
    // A reply as the streaming parser makes it: settled blocks keep their objects.
    const b0 = p('b0', 'Monday: rest.')
    const steps: Array<ReadonlyArray<ChatMessageInput>> = [
      [user],
      [user, message('a0', [], { status: 'waiting' })],
      [user, message('a0', [p('b0', 'Mon')], { status: 'streaming' })],
      [user, message('a0', [b0], { status: 'streaming' })],
      [user, message('a0', [b0, p('b1', 'Tues')], { status: 'streaming' })],
      [user, message('a0', [b0, p('b1', 'Tuesday: run.')], { status: 'streaming' })],
      [user, message('a0', [b0, p('b1', 'Tuesday: run.')], { status: 'done' })],
      [user, message('a0', [b0, p('b1', 'Tuesday: run.')], { status: 'done', note: 'Stopped.' })],
    ]
    let shown: ReadonlyArray<WireMessage> = []
    let previous: ReadonlyArray<ChatMessageInput> | undefined
    const appends: Array<number> = []
    for (const step of steps) {
      const ops = planChat(previous, step)
      for (const op of ops) if (op.op === 'appendToMessage') appends.push((JSON.parse(op.json) as { keep: number }).keep)
      shown = applyOps(shown, ops)
      expect(shown).toEqual(step.map(toWireMessage))
      previous = step
    }
    // The growing second paragraph went as tails after the settled first one.
    expect(appends).toEqual([1, 1])
  })

  it('ignores a call for a message it does not have', () => {
    const shown = applyOps([], [{ op: 'setMessage', id: 'nope', json: JSON.stringify(toWireMessage(message('nope', []))) }])
    expect(shown).toEqual([])
  })
})

describe('attachments and feedback', () => {
  const photo = { id: 'a1', kind: 'image' as const, name: 'IMG_1.jpg', size: 2048, uri: 'file:///tmp/IMG_1.jpg', width: 400, height: 300 }
  const plan = { id: 'a2', kind: 'file' as const, name: 'Plan.pdf', size: 1536, uri: 'file:///tmp/Plan.pdf' }

  it('a message carries its attachments as att, with an image size as w and h, and its feedback as fb', () => {
    const wire = toWireMessage(message('u1', [p('b0', 'Look')], { role: 'user', attachments: [photo, plan] }))
    expect(wire.att).toEqual([
      { id: 'a1', kind: 'image', name: 'IMG_1.jpg', size: 2048, uri: 'file:///tmp/IMG_1.jpg', w: 400, h: 300 },
      { id: 'a2', kind: 'file', name: 'Plan.pdf', size: 1536, uri: 'file:///tmp/Plan.pdf' },
    ])
    expect(toWireMessage(message('r1', [], { feedback: 'good' })).fb).toBe('good')
  })

  it('leaves att and fb out when there are none', () => {
    const json = JSON.stringify(toWireMessage(message('r1', [p('b0', 'Hi')], { attachments: [] })))
    expect(json).not.toContain('"att"')
    expect(json).not.toContain('"fb"')
  })

  it('a change of feedback sends the whole message, not a tail', () => {
    const blocks = [p('b0', 'Rest'), p('b1', 'Sleep')]
    const before = [message('r1', blocks)]
    const after = [message('r1', blocks, { feedback: 'bad' })]
    const ops = planChat(before, after)
    expect(ops.map(op => op.op)).toEqual(['setMessage'])
    expect(applyOps(applyOps([], planChat(undefined, before)), ops)[0]!.fb).toBe('bad')
  })

  it('the same attachments array sends nothing; a new one sends the message', () => {
    const blocks = [p('b0', 'Look')]
    const attachments = [photo]
    const before = [message('u1', blocks, { role: 'user', attachments })]
    expect(planChat(before, [message('u1', blocks, { role: 'user', attachments })])).toEqual([])
    expect(planChat(before, [message('u1', blocks, { role: 'user', attachments: [photo, plan] })]).map(op => op.op)).toEqual(['setMessage'])
  })

  it('reads picked attachments from the event, and nothing from text it cannot read', () => {
    const json = JSON.stringify([{ id: 'a1', kind: 'image', name: 'IMG_1.jpg', size: 2048, uri: 'file:///tmp/IMG_1.jpg', w: 400, h: 300 }, { id: 3 }])
    expect(readPickedAttachments(json)).toEqual([photo])
    expect(readPickedAttachments('not json')).toEqual([])
    expect(readPickedAttachments('{"id":"a"}')).toEqual([])
  })
})
