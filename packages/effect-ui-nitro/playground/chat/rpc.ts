/**
 * The Chat screen's server contract, as Effect RPC: what goes over the
 * wire, and the client the screen talks to.
 *
 * - `ChatHistory`: the messages so far.
 * - `ChatSend`: saves the person's message and starts a reply. Answers
 *   with the reply's id at once; the words come through `ChatReply`.
 * - `ChatReply`: the reply's words as a stream of text pieces. Ending the
 *   stream on the client (the screen stops following it) interrupts it on
 *   the server.
 * - `ChatRetry`: takes the last reply out of the history and starts a new
 *   one for the same message (Retry in the Native chat's action row).
 *
 * Two ways to reach a server, both giving the same `ChatClient`:
 *
 * - `ChatClient.fake(...)`: the server runs in the app, in the same
 *   JavaScript (see `server.ts`). Requests go through Effect RPC's client
 *   and server without serialization, so the screen uses the real RPC
 *   machinery, interrupts included.
 * - `ChatClient.http(url)`: NDJSON over HTTP to `url`, the way journai's
 *   apps reach `AppRpc` at `/rpc`. On the phone `fetch` is Nitro UI's
 *   (`nitro-networking`), whose response body is a stream, so the words
 *   arrive as the server sends them.
 */
import { Context, Effect, Layer, Schema, Stream } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcTest } from 'effect/rpc'

export const Role = Schema.Literals(['user', 'assistant'])
export type Role = typeof Role.Type

/**
 * An image or file sent with a message: its name, size and a file URL on
 * the phone. The fake server reads only the names; the bytes are not
 * uploaded.
 */
export const ChatAttachment = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(['image', 'file']),
  name: Schema.String,
  size: Schema.Number,
  uri: Schema.String,
  /** An image's size in pixels, 0 when unknown. */
  width: Schema.Number,
  height: Schema.Number,
})
export type ChatAttachment = typeof ChatAttachment.Type

export const ChatMessage = Schema.Struct({
  id: Schema.String,
  role: Role,
  text: Schema.String,
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
})
export type ChatMessage = typeof ChatMessage.Type

/**
 * A file sent with a message goes as a line at the end of its text, such as
 * `Attached: Plan.pdf (1.5 KB)`. The contract stays text only: the file's
 * bytes are not uploaded.
 */
export const attachmentLine = (name: string, size: string): string => `Attached: ${name} (${size})`

/** The names of the files a message's attachment lines name. */
export const attachedNames = (text: string): Array<string> =>
  [...text.matchAll(/^Attached: (.+) \([^()]*\)$/gm)].map(match => match[1]!)

export class ChatError extends Schema.TaggedError<ChatError>()('ChatError', {
  reason: Schema.String,
}) {}

export class ChatRpcs extends RpcGroup.make(
  Rpc.make('ChatHistory', { success: Schema.Array(ChatMessage), error: ChatError }),
  Rpc.make('ChatSend', {
    /** `id` is made by the client, so the message has the same key before and after the server has it. */
    payload: { id: Schema.String, text: Schema.String, attachments: Schema.optional(Schema.Array(ChatAttachment)) },
    success: Schema.Struct({ replyId: Schema.String }),
    error: ChatError,
  }),
  Rpc.make('ChatRetry', {
    /** The last reply: it leaves the history and a new reply to the same message starts. */
    payload: { replyId: Schema.String },
    success: Schema.Struct({ replyId: Schema.String }),
    error: ChatError,
  }),
  Rpc.make('ChatReply', {
    payload: { replyId: Schema.String },
    success: Schema.String,
    error: ChatError,
    stream: true,
  }),
) {}

/** What the screen needs from a chat server. */
export interface ChatClientShape {
  readonly history: Effect.Effect<ReadonlyArray<ChatMessage>, ChatError>
  readonly send: (message: {
    readonly id: string
    readonly text: string
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined
  }) => Effect.Effect<{ readonly replyId: string }, ChatError>
  /** Runs the last turn again: the reply `replyId` is dropped and a new one starts. */
  readonly retry: (replyId: string) => Effect.Effect<{ readonly replyId: string }, ChatError>
  /** The reply's text, a piece at a time. */
  readonly reply: (replyId: string) => Stream.Stream<string, ChatError>
}

/** A transport failure, for the screen. */
const toChatError = (error: unknown): ChatError =>
  error instanceof ChatError ? error : new ChatError({ reason: error instanceof Error ? error.message : String(error) })

const shapeOf = <E>(rpc: RpcClient.RpcClient<RpcGroup.Rpcs<typeof ChatRpcs>, E>): ChatClientShape => ({
  history: rpc.ChatHistory().pipe(Effect.mapError(toChatError)),
  send: ({ id, text, attachments }) =>
    rpc.ChatSend(attachments === undefined ? { id, text } : { id, text, attachments }).pipe(Effect.mapError(toChatError)),
  retry: replyId => rpc.ChatRetry({ replyId }).pipe(Effect.mapError(toChatError)),
  reply: replyId => rpc.ChatReply({ replyId }).pipe(Stream.mapError(toChatError)),
})

export class ChatClient extends Context.Service<ChatClient, ChatClientShape>()('Chat/ChatClient') {
  /** The client over any RPC protocol. */
  static readonly layer: Layer.Layer<ChatClient, never, RpcClient.Protocol> = Layer.effect(
    ChatClient,
    Effect.map(RpcClient.make(ChatRpcs), shapeOf),
  )

  /** NDJSON over HTTP, to an RPC server at `url` (for journai, its `/rpc`). */
  static http(url: string): Layer.Layer<ChatClient> {
    return ChatClient.layer.pipe(
      Layer.provide(RpcClient.layerProtocolHttp({ url })),
      Layer.provide([RpcSerialization.layerNdjson, FetchHttpClient.layer]),
    )
  }

  /** The client straight to handlers in this JavaScript, through Effect RPC with no serialization. */
  static inProcess<R>(
    handlers: Layer.Layer<Rpc.ToHandler<RpcGroup.Rpcs<typeof ChatRpcs>>, never, R>,
  ): Layer.Layer<ChatClient, never, R> {
    return Layer.effect(ChatClient, Effect.map(RpcTest.makeClient(ChatRpcs), shapeOf)).pipe(Layer.provide(handlers))
  }
}
