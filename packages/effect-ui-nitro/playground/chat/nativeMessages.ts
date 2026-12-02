/**
 * The Native chat screen's messages, as nitro-chat-view draws them: the
 * history, then the reply being written if the history does not have it yet.
 *
 * Replies are markdown, read by the same streaming parser as the Chat
 * screen. A message's blocks are kept between draws: the same text gives
 * the same array, and a reply that grows goes through `advance`, which
 * keeps settled blocks as the same objects. The host then sends the view
 * nothing for messages that did not change and only the tail of the one
 * that grew. User messages are shown as typed, in one paragraph (none
 * when only attachments were sent). Attachments are kept as the same array
 * while their files are the same, and the feedback chosen for a reply goes
 * with it.
 */
import type { ChatFeedback, ChatMessageInput } from 'nitro-chat-view/wire'

import { advance, type Block, start, type State } from './markdown.ts'
import type { ChatAttachment, ChatMessage } from './rpc.ts'

/** The reply being written: the same fields the Chat screen keeps. */
export interface ReplyView {
  readonly replyId: string
  readonly text: string
  readonly status: 'waiting' | 'streaming' | 'done' | 'stopped' | 'failed'
  readonly reason: string
}

export const isStreaming = (reply: ReplyView | null): boolean =>
  reply !== null && (reply.status === 'waiting' || reply.status === 'streaming')

export const noteOf = (reply: ReplyView): string =>
  reply.status === 'stopped' ? 'Stopped.' : reply.status === 'failed' ? `The reply failed: ${reply.reason}` : ''

interface Parsed {
  readonly text: string
  readonly open: boolean
  readonly state: State
}

/** A memory of each message's blocks. One per screen. */
export const makeMessages = () => {
  const parsed = new Map<string, Parsed>()
  const typed = new Map<string, { readonly text: string; readonly blocks: ReadonlyArray<Block> }>()

  const markdown = (id: string, text: string, open: boolean): ReadonlyArray<Block> => {
    const before = parsed.get(id)
    if (before !== undefined && before.text === text && before.open === open) return before.state.blocks
    const state = advance(before?.state ?? start(), text, { open })
    parsed.set(id, { text, open, state })
    return state.blocks
  }

  const plain = (id: string, text: string): ReadonlyArray<Block> => {
    const before = typed.get(id)
    if (before !== undefined && before.text === text) return before.blocks
    const blocks: ReadonlyArray<Block> = text === '' ? [] : [{ _tag: 'Paragraph', key: 'b0', runs: [{ text }] }]
    typed.set(id, { text, blocks })
    return blocks
  }

  const files = new Map<string, { readonly key: string; readonly list: ReadonlyArray<ChatAttachment> }>()

  /** The same array while the files are the same: the history is read again after each reply, as new objects. */
  const attachments = (message: ChatMessage): ReadonlyArray<ChatAttachment> | undefined => {
    const list = message.attachments
    if (list === undefined || list.length === 0) return undefined
    const key = list.map(each => `${each.id} ${each.uri}`).join('\n')
    const before = files.get(message.id)
    if (before !== undefined && before.key === key) return before.list
    files.set(message.id, { key, list })
    return list
  }

  return (
    history: ReadonlyArray<ChatMessage>,
    reply: ReplyView | null,
    feedback: Readonly<Record<string, ChatFeedback>> = {},
  ): Array<ChatMessageInput> => {
    const messages: Array<ChatMessageInput> = history.map(message => ({
      id: message.id,
      role: message.role,
      status: 'done',
      note: reply !== null && reply.replyId === message.id ? noteOf(reply) : '',
      blocks: message.role === 'user' ? plain(message.id, message.text) : markdown(message.id, message.text, false),
      attachments: attachments(message),
      feedback: feedback[message.id],
    }))
    if (reply !== null && !history.some(message => message.id === reply.replyId)) {
      const streaming = isStreaming(reply)
      messages.push({
        id: reply.replyId,
        role: 'assistant',
        status: reply.status === 'waiting' ? 'waiting' : streaming ? 'streaming' : 'done',
        note: noteOf(reply),
        blocks: reply.status === 'waiting' ? [] : markdown(reply.replyId, reply.text, streaming),
        feedback: feedback[reply.replyId],
      })
    }
    return messages
  }
}
