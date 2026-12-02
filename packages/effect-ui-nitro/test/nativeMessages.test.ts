/**
 * The Native chat screen's messages: the history and the reply being
 * written, as the blocks nitro-chat-view draws. What matters is object
 * identity: blocks that did not change keep their object, so the host's
 * plan sends nothing for them, and a streamed reply sends only its tail.
 */
import { describe, expect, it } from 'vitest'

import { planChat } from 'nitro-chat-view/wire'
import { parse } from '../playground/chat/markdown.ts'
import { makeMessages, type ReplyView } from '../playground/chat/nativeMessages.ts'
import type { ChatMessage } from '../playground/chat/rpc.ts'

const HISTORY: ReadonlyArray<ChatMessage> = [
  { id: 'u0', role: 'user', text: 'Is **rest** needed?' },
  { id: 'a0', role: 'assistant', text: '## Rest\n\nTake **one day** off.' },
]

const reply = (text: string, status: ReplyView['status'], reason = ''): ReplyView => ({ replyId: 'reply-1', text, status, reason })

describe('the messages the native chat view gets', () => {
  it('shows a user message as typed, and a reply as parsed markdown', () => {
    const messagesOf = makeMessages()
    const [user, answer] = messagesOf(HISTORY, null)
    expect(user).toEqual({ id: 'u0', role: 'user', status: 'done', note: '', blocks: [{ _tag: 'Paragraph', key: 'b0', runs: [{ text: 'Is **rest** needed?' }] }] })
    expect(answer!.blocks).toEqual(parse(HISTORY[1]!.text).blocks)
  })

  it('gives the same blocks for the same text, so a redraw sends nothing', () => {
    const messagesOf = makeMessages()
    const first = messagesOf(HISTORY, null)
    const again = messagesOf([...HISTORY], null)
    expect(planChat(first, again)).toEqual([])
  })

  it('a waiting reply has no blocks; a stopped or failed one says why under it', () => {
    const messagesOf = makeMessages()
    expect(messagesOf(HISTORY, reply('', 'waiting'))[2]).toMatchObject({ id: 'reply-1', role: 'assistant', status: 'waiting', blocks: [] })
    expect(messagesOf(HISTORY, reply('Rest', 'stopped'))[2]).toMatchObject({ status: 'done', note: 'Stopped.' })
    expect(messagesOf(HISTORY, reply('Rest', 'failed', 'offline'))[2]).toMatchObject({ status: 'done', note: 'The reply failed: offline' })
  })

  it('a growing reply keeps its settled blocks, so only its tail is sent', () => {
    const messagesOf = makeMessages()
    const before = messagesOf(HISTORY, reply('Monday: rest.\n\nTues', 'streaming'))
    const after = messagesOf(HISTORY, reply('Monday: rest.\n\nTuesday: an easy run.', 'streaming'))
    const ops = planChat(before, after)
    expect(ops.map(op => op.op)).toEqual(['appendToMessage'])
    expect(JSON.parse(ops[0]!.json).keep).toBe(1)
  })

  it('a finished reply that comes back in the history sends nothing', () => {
    const messagesOf = makeMessages()
    const text = 'Monday: rest.\n\nTuesday: an easy run.'
    const done = messagesOf(HISTORY, reply(text, 'done'))
    const saved = messagesOf([...HISTORY, { id: 'reply-1', role: 'assistant', text }], reply(text, 'done'))
    expect(planChat(done, saved)).toEqual([])
  })
})
