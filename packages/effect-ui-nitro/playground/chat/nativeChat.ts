/**
 * Native chat: the Chat screen's conversation drawn by one native view,
 * nitro-chat-view's `chatView`. The transcript list, the markdown, the
 * thinking row, the composer, the keyboard and every scroll are native;
 * this screen only says what the messages are and answers events.
 *
 * It uses what Chat uses: the `ChatHistory` query, the `SendChat` and
 * `StreamReply` Commands against the same fake server, nitro-system's
 * speech (Mic) and document picker (Attach), and `OpenLink`. So the two
 * screens can be held side by side on a phone. See docs/NATIVE_CHAT.md.
 *
 * - The composer's text is the Model's `draft`: the view sends
 *   `changeText` as the person types and `send` with the text; the screen
 *   clears the draft and the view follows the prop.
 * - Messages are the parser's blocks (`nativeMessages.ts`), kept between
 *   draws so the host sends only the tail of a streaming reply.
 * - The notice line over the composer says what Chat shows in its own
 *   rows: listening, why a message was not sent.
 * - Attachments wait over the composer (`composerAttachments`) until Send:
 *   photos and camera pictures are picked natively and arrive as
 *   `attachmentsPicked`; Files opens nitro-system's document picker here.
 *   They go with the message to the server, which names them in its reply.
 * - A reply's action row sends `contextAction`: Copy and Share are done
 *   natively; Retry runs the last turn again (`RetryChat`); Good and Bad
 *   are kept in the Model and drawn on the reply. A user message's menu
 *   has Edit, which puts its text back in the composer.
 * - "Ask Sam about this" on selected reply text quotes it into the composer.
 */
import { Command, Subscription, UiSchema } from '@effect/ui'
import { Effect, Schema, Stream } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Speech } from 'nitro-system/effect'

import * as Nitro from '../../src/Nitro.ts'
import { AskMicrophone, PickDocument, StopListening } from '../system.ts'
import { quoted } from './chat.ts'
import { ChatHistory, OpenLink, RetryChat, SendChat, StreamReply } from './data.ts'
import { isStreaming, makeMessages, type ReplyView } from './nativeMessages.ts'
import { ChatAttachment } from './rpc.ts'

const Reply = Schema.Struct({
  replyId: Schema.String,
  text: Schema.String,
  status: Schema.Literals(['waiting', 'streaming', 'done', 'stopped', 'failed']),
  reason: Schema.String,
})

const Picked = Schema.Struct({ name: Schema.String, size: Schema.Number, type: Schema.String, uri: Schema.String })

const Feedback = Schema.Literals(['good', 'bad'])

const Listening = Schema.Literals(['idle', 'asking', 'listening', 'stopping'])

const Model = Schema.Struct({
  draft: Schema.String,
  isSending: Schema.Boolean,
  reply: Schema.NullOr(Reply),
  /** Why a message was not sent, or what went wrong with Mic or Attach. Empty for none. */
  notice: Schema.String,
  listening: Listening,
  /** One speech session per press of Mic. */
  listenRun: Schema.Number,
  /** What was in the composer when listening began; the words heard go after it. */
  speechBase: Schema.String,
  /** Waiting over the composer; they go with the next message. */
  attachments: Schema.Array(ChatAttachment),
  /** Files picked so far, for their ids. */
  filesPicked: Schema.Number,
  /** Good or Bad per reply id. */
  feedback: Schema.Record(Schema.String, Feedback),
})

export const NativeChatMessages = UiSchema.TaggedEnum({
  ChangedDraft: { text: Schema.String },
  PressedSend: { text: Schema.String },
  Sent: { replyId: Schema.String },
  FailedSend: { reason: Schema.String, text: Schema.String },
  GotPiece: { replyId: Schema.String, text: Schema.String, isDone: Schema.Boolean },
  FailedReply: { replyId: Schema.String, reason: Schema.String },
  PressedStop: {},
  OpenedLink: { href: Schema.String },
  ChoseAction: { id: Schema.String, action: Schema.String },
  FailedRetry: { reason: Schema.String },
  AskedAbout: { text: Schema.String },
  PressedMic: {},
  GotMicrophone: { permission: Schema.String },
  Heard: { text: Schema.String, isFinal: Schema.Boolean },
  SpeechFailed: { message: Schema.String },
  PressedAttach: { source: Schema.String },
  PickedFile: { picked: Schema.NullOr(Picked) },
  PickFailed: { message: Schema.String },
  PickedPhotos: { attachments: Schema.Array(ChatAttachment) },
  RemovedAttachment: { id: Schema.String },
})

/** The playground shows one Native chat screen at a time, so one memory of blocks is enough. */
const messagesOf = makeMessages()

const streamReply = (replyId: string) =>
  StreamReply.make({ replyId }).pipe(
    Command.match({
      onSuccess: ({ text, isDone }) => NativeChatMessages.GotPiece({ replyId, text, isDone }),
      onFailure: error => NativeChatMessages.FailedReply({ replyId, reason: error.reason }),
    }),
  )

/** One speech session per press of Mic. Taking it off (Send, leaving the screen) cancels it. */
const listening = (run: number) =>
  Subscription.make('NativeChat/listen', [run], () =>
    Stream.unwrap(
      Effect.map(Effect.service(Speech), speech =>
        speech.listen().pipe(
          Stream.map(heard => NativeChatMessages.Heard(heard)),
          Stream.catchTag('SpeechError', error => Stream.make(NativeChatMessages.SpeechFailed({ message: error.message }))),
        ),
      ),
    ),
  )

/** Text quoted into the composer, before what is typed there. */
const quoteInto = (text: string) => (draft: string) => `${quoted(text)}\n\n${draft}`

const without = <A>(record: Readonly<Record<string, A>>, key: string): Record<string, A> =>
  Object.fromEntries(Object.entries(record).filter(([each]) => each !== key))

/** The words heard, after what was typed before. */
const withSpeech = (base: string, heard: string): string => (base.trim() === '' ? heard : `${base.trimEnd()} ${heard}`)

export const NativeChat = Nitro.component({
  name: 'NativeChat',
  props: Schema.Struct({}),
  model: Model,
  message: NativeChatMessages,
  queries: {
    history: { query: ChatHistory, args: () => ({}) },
  },
}).make({
  init: () => ({
    draft: '',
    isSending: false,
    reply: null,
    notice: '',
    listening: 'idle' as const,
    listenRun: 0,
    speechBase: '',
    attachments: [],
    filesPicked: 0,
    feedback: {},
  }),
  update: {
    ChangedDraft: ($, { text }) => $.evolve({ draft: text, notice: '' }),
    PressedSend: ($, { text: typedText }) => {
      const text = typedText.trim()
      const attachments = $.model.attachments
      const history = $.queries.history
      if ((text === '' && attachments.length === 0) || $.model.isSending || isStreaming($.model.reply) || !AsyncResult.isSuccess(history)) {
        return $.model
      }
      // The history grows by one with every message sent, so its length makes a new id.
      const id = `user-${history.value.length}`
      return $.evolve({ draft: '', attachments: () => [], listening: 'idle' as const, isSending: true, notice: '' }).run(
        SendChat.make(attachments.length === 0 ? { id, text } : { id, text, attachments }).pipe(
          Command.match({
            onSuccess: ({ replyId }) => NativeChatMessages.Sent({ replyId }),
            onFailure: error => NativeChatMessages.FailedSend({ reason: error.reason, text }),
          }),
        ),
      )
    },
    Sent: ($, { replyId }) =>
      $.evolve({ isSending: false, reply: { replyId, text: '', status: 'waiting' as const, reason: '' } }).run(streamReply(replyId)),
    // The message comes back to the composer, so nothing typed is lost.
    FailedSend: ($, { reason, text }) =>
      $.evolve({ isSending: false, notice: `Not sent: ${reason}`, draft: draft => (draft === '' ? text : draft) }),
    GotPiece: ($, { replyId, text, isDone }) => {
      const reply = $.model.reply
      if (reply === null || reply.replyId !== replyId || !isStreaming(reply)) return $.model
      return $.evolve({ reply: { ...reply, text: reply.text + text, status: isDone ? ('done' as const) : ('streaming' as const) } })
    },
    FailedReply: ($, { replyId, reason }) => {
      const reply = $.model.reply
      if (reply === null || reply.replyId !== replyId || !isStreaming(reply)) return $.model
      return $.evolve({ reply: { ...reply, status: 'failed' as const, reason } })
    },
    PressedStop: $ => {
      const reply = $.model.reply
      if (reply === null || !isStreaming(reply)) return $.model
      return $.evolve({ reply: { ...reply, status: 'stopped' as const } }).run(Command.interrupt(StreamReply))
    },
    OpenedLink: ($, { href }) => $.run(OpenLink.make({ href }).pipe(Command.asNoop)),
    // Copy and Share are done natively (the pasteboard, the share sheet); the rest is here.
    ChoseAction: ($, { id, action }) => {
      const history = $.queries.history
      const reply = $.model.reply
      const saved = AsyncResult.isSuccess(history) ? history.value.find(message => message.id === id) : undefined
      const text = saved?.text ?? (reply?.replyId === id ? reply.text : undefined)
      switch (action) {
        case 'reply':
          return text === undefined ? $.model : $.evolve({ draft: quoteInto(text), notice: '' })
        case 'edit':
          return saved?.role !== 'user' ? $.model : $.evolve({ draft: () => saved.text, notice: '' })
        case 'good':
        case 'bad':
          return $.evolve({ feedback: feedback => (feedback[id] === action ? without(feedback, id) : { ...feedback, [id]: action }) })
        case 'retry': {
          if (!AsyncResult.isSuccess(history) || $.model.isSending || isStreaming(reply)) return $.model
          const last = history.value.at(-1)
          // The finished reply may still be only in the Model, until the history is read again.
          const isLatest =
            (last?.id === id && last.role === 'assistant') ||
            (reply?.replyId === id && last?.role === 'user' && !history.value.some(message => message.id === id))
          if (!isLatest) return $.evolve({ notice: () => 'Only the latest reply can be tried again.' })
          return $.evolve({ reply: null, isSending: true, notice: '', feedback: feedback => without(feedback, id) }).run(
            RetryChat.make({ replyId: id }).pipe(
              Command.match({
                onSuccess: ({ replyId }) => NativeChatMessages.Sent({ replyId }),
                onFailure: error => NativeChatMessages.FailedRetry({ reason: error.reason }),
              }),
            ),
          )
        }
        default:
          return $.model
      }
    },
    FailedRetry: ($, { reason }) => $.evolve({ isSending: false, notice: () => `Not tried again: ${reason}` }),
    AskedAbout: ($, { text }) => (text.trim() === '' ? $.model : $.evolve({ draft: quoteInto(text.trim()), notice: '' })),
    PressedMic: $ => {
      switch ($.model.listening) {
        case 'listening':
          return $.evolve({ listening: 'stopping' as const }).run(StopListening.make().pipe(Command.asNoop))
        case 'idle':
          return $.evolve({ listening: 'asking' as const, notice: '' }).run(
            AskMicrophone.make().pipe(Command.map(permission => NativeChatMessages.GotMicrophone({ permission }))),
          )
        default:
          return $.model
      }
    },
    GotMicrophone: ($, { permission }) =>
      $.model.listening !== 'asking'
        ? $.model
        : permission === 'granted'
          ? $.evolve({ listening: 'listening' as const, listenRun: n => n + 1, speechBase: () => $.model.draft })
          : $.evolve({ listening: 'idle' as const, notice: () => `The microphone is ${permission}.` }),
    Heard: ($, { text, isFinal }) =>
      $.model.listening !== 'listening' && $.model.listening !== 'stopping'
        ? $.model
        : $.evolve({
            draft: () => withSpeech($.model.speechBase, text),
            ...(isFinal ? { listening: 'idle' as const } : {}),
          }),
    SpeechFailed: ($, { message }) => $.evolve({ listening: 'idle' as const, notice: () => message }),
    // Files: nitro-system's document picker. Photos and the camera are picked natively.
    PressedAttach: ($, { source }) =>
      source !== 'files' && source !== ''
        ? $.model
        : $.run(
        PickDocument.make().pipe(
          Command.match({
            onSuccess: picked => NativeChatMessages.PickedFile({ picked }),
            onFailure: message => NativeChatMessages.PickFailed({ message }),
          }),
        ),
      ),
    // A cancel adds nothing.
    PickedFile: ($, { picked }) => {
      if (picked === null) return $.model
      const n = $.model.filesPicked + 1
      const file = { id: `file-${n}`, kind: 'file' as const, name: picked.name, size: picked.size, uri: picked.uri, width: 0, height: 0 }
      return $.evolve({ attachments: list => [...list, file], filesPicked: () => n, notice: '' })
    },
    PickFailed: ($, { message }) => $.evolve({ notice: () => message }),
    PickedPhotos: ($, { attachments }) => $.evolve({ attachments: list => [...list, ...attachments], notice: '' }),
    RemovedAttachment: ($, { id }) => $.evolve({ attachments: list => list.filter(each => each.id !== id) }),
  },
  subscriptions: ({ model }) => [(model.listening === 'listening' || model.listening === 'stopping') && listening(model.listenRun)],
  view: (h, model) => {
    const history = h.queries.history
    const reply: ReplyView | null = model.reply
    const messages = AsyncResult.isSuccess(history) ? messagesOf(history.value, reply, model.feedback) : []
    const isListening = model.listening === 'listening' || model.listening === 'stopping'
    const notice = isListening
      ? 'Listening. Press Mic again to stop.'
      : model.notice !== ''
        ? model.notice
        : AsyncResult.isFailure(history)
          ? 'The chat could not be loaded.'
          : !AsyncResult.isSuccess(history)
            ? 'Loading the chat'
            : ''
    return h.view
      .testId('native-chat')
      .layout({ flex: 1 })
      .children(
        h.chatView
          .testId('native-chat-view')
          .layout({ flex: 1 })
          .set({
            messages,
            isStreaming: isStreaming(model.reply),
            composerText: model.draft,
            composerAttachments: model.attachments,
            placeholder: 'Ask about training, recovery or the week ahead',
            showsMic: true,
            showsAttach: true,
            notice,
          })
          .on('changeText', ({ text }) => NativeChatMessages.ChangedDraft({ text }))
          .on('send', ({ text }) => NativeChatMessages.PressedSend({ text }))
          .on('stopPressed', () => NativeChatMessages.PressedStop())
          .on('micPressed', () => NativeChatMessages.PressedMic())
          .on('attachPressed', ({ source }) => NativeChatMessages.PressedAttach({ source }))
          .on('attachmentsPicked', ({ attachments }) =>
            NativeChatMessages.PickedPhotos({
              attachments: attachments.map(each => ({ ...each, width: each.width ?? 0, height: each.height ?? 0 })),
            }),
          )
          .on('attachmentRemoved', ({ id }) => NativeChatMessages.RemovedAttachment({ id }))
          .on('askAbout', ({ text }) => NativeChatMessages.AskedAbout({ text }))
          .on('linkPressed', ({ url }) => NativeChatMessages.OpenedLink({ href: url }))
          .on('contextAction', ({ id, action }) => NativeChatMessages.ChoseAction({ id, action })),
      )
  },
})

