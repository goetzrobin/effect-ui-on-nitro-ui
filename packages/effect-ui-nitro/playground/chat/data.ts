/**
 * How the Chat screen reaches its server: one Query and three Commands,
 * each a thin wrapper over `ChatClient`.
 *
 * - `ChatHistory` (Query): the messages so far. The cache keeps it, and
 *   the Commands below mark it old when they change it.
 * - `SendChat` (Command): saves the person's message and starts a reply.
 *   The message is in the history from the moment the Command is issued
 *   (an optimistic patch), and comes off again if the server refuses.
 * - `RetryChat` (Command): runs the last turn again. The old reply leaves
 *   the history at once (an optimistic patch); the new one streams through
 *   `StreamReply`.
 * - `StreamReply` (Stream Command): the reply's words, one Message each.
 *   Interrupting it (Stop, or leaving the screen) interrupts the RPC
 *   stream, and the server stops. When it ends, in any way, the history is
 *   marked old, so it is read again with the saved reply in it.
 * - `OpenLink` (Command): opens a link through the host.
 */
import { Command, Query } from '@effect/ui'
import { Effect, Layer, Schema, Stream } from 'effect'

import * as Nitro from '../../src/Nitro.ts'
import { ChatAttachment, ChatClient, ChatError, ChatMessage } from './rpc.ts'

export class ChatHistory extends Query.Service<ChatHistory>()('Chat/ChatHistory', {
  args: {},
  success: Schema.Array(ChatMessage),
  error: ChatError,
  staleTime: '1 minute',
}) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(ChatClient), client => () => client.history))
}

export class SendChat extends Command.Service<SendChat>()('Chat/SendChat', {
  args: { id: Schema.String, text: Schema.String, attachments: Schema.optional(Schema.Array(ChatAttachment)) },
  success: Schema.Struct({ replyId: Schema.String }),
  error: ChatError,
  optimistic: ({ id, text, attachments }) => [
    ChatHistory.patch({}, messages =>
      messages.some(message => message.id === id)
        ? messages
        : [...messages, attachments === undefined || attachments.length === 0 ? { id, role: 'user', text } : { id, role: 'user', text, attachments }],
    ),
  ],
}) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(ChatClient), client => args => client.send(args)))
}

export class RetryChat extends Command.Service<RetryChat>()('Chat/RetryChat', {
  args: { replyId: Schema.String },
  success: Schema.Struct({ replyId: Schema.String }),
  error: ChatError,
  optimistic: ({ replyId }) => [ChatHistory.patch({}, messages => messages.filter(message => message.id !== replyId))],
}) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(ChatClient), client => ({ replyId }) => client.retry(replyId)))
}

/** One piece of a reply, or its end. */
export const ReplyPiece = Schema.Struct({ text: Schema.String, isDone: Schema.Boolean })

export class StreamReply extends Command.Service<StreamReply>()('Chat/StreamReply', {
  args: { replyId: Schema.String },
  success: ReplyPiece,
  error: ChatError,
  stream: true,
  invalidates: () => [ChatHistory.entry({})],
}) {
  static readonly layer = this.toLayer(
    Effect.map(Effect.service(ChatClient), client => ({ replyId }) =>
      client.reply(replyId).pipe(
        Stream.map(text => ({ text, isDone: false })),
        Stream.concat(Stream.succeed({ text: '', isDone: true })),
      ),
    ),
  )
}

export class OpenLink extends Command.Service<OpenLink>()('Chat/OpenLink', {
  args: { href: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ href }) => Nitro.Host.use(host => Effect.sync(() => host.natives.openURL(href)))),
  )
}

/** What the Chat screen needs, given a `ChatClient`. */
export const ChatServices = Layer.mergeAll(ChatHistory.layer, SendChat.layer, RetryChat.layer, StreamReply.layer, OpenLink.layer)
