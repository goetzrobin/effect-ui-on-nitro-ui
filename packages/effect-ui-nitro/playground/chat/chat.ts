/**
 * Chat: a conversation in the native list, a Liquid Glass composer that
 * rides on the keyboard, and replies that stream in as markdown.
 *
 * - The history is the `ChatHistory` query. Sending is the `SendChat`
 *   Command, and the reply is the `StreamReply` Stream Command, one
 *   Message per piece. Stop interrupts it. See `data.ts`.
 * - Until the first word, the reply shows the thinking indicator: the
 *   shader one (`../thinking.ts`) when the app has the shader view, else
 *   the three dots (`thinkingDots.ts`). Then its text is drawn by
 *   `Markdown`, which draws again only the last block as words arrive.
 * - The list keeps the newest message's bottom edge in view while it
 *   follows (`follow.ts`). A finger on the conversation stops that;
 *   sending or Latest starts it again.
 * - With nitro-system's context menu (iOS), a long press on a message
 *   opens the menu: Select (or Deselect) and Reply, which quotes the
 *   message into the composer. The menu and the hold timer would both
 *   answer the same long press, so with the menu there is no hold timer.
 *   Without it, holding a message for half a second selects it: it gets a
 *   border, and holding it again lets it go. There is nothing to do with a
 *   selected message yet: Nitro UI has no pasteboard to copy to.
 * - Mic (nitro-system's Speech): the words fill the field as they are
 *   heard, after anything already typed. The final text stays for the
 *   person to send. A second press stops listening; sending stops it too.
 * - Attach (nitro-system's Documents): the picked file shows as a chip over
 *   the field. Sending adds an attachment line to the message (`rpc.ts`).
 * - The composer sits above the keyboard: the screen's bottom padding is
 *   the keyboard's inset, which Nitro UI reports on every frame while the
 *   keyboard moves.
 */
import { Command, Subscription, UiSchema } from '@effect/ui'
import { Effect, Queue, Schema, Stream } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Speech } from 'nitro-system/effect'

import * as Nitro from '../../src/Nitro.ts'
import { ShaderSupport } from '../breathing.ts'
import * as Look from '../look.ts'
import { AskMicrophone, fileSize, PickDocument, StopListening } from '../system.ts'
import { thinkingIndicator } from '../thinking.ts'
import { ChatHistory, OpenLink, SendChat, StreamReply } from './data.ts'
import * as Follow from './follow.ts'
import { Markdown, MarkdownEvents } from './markdownView.ts'
import { attachmentLine, type ChatMessage } from './rpc.ts'
import { thinkingDots } from './thinkingDots.ts'

/** How long a finger rests on a message before it is selected, in ms. */
export const HOLD_MS = 500

// ROWS

const Row = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(['user', 'assistant']),
  text: Schema.String,
  /** The reply is still coming: its last block is open. */
  isStreaming: Schema.Boolean,
  /** No word yet: show the thinking dots. */
  isWaiting: Schema.Boolean,
  isSelected: Schema.Boolean,
  isPressed: Schema.Boolean,
  /** A line under the message: why a reply stopped. Empty for none. */
  note: Schema.String,
  /** Draw the thinking indicator with the shader view, not the dots. */
  shader: Schema.Boolean,
  /** The message has the context menu (Select, Reply). */
  hasMenu: Schema.Boolean,
})
type Row = typeof Row.Type

const RowMessage = UiSchema.TaggedEnum({
  PressedIn: {},
  PressedOut: {},
  OpenedLink: { href: Schema.String },
  ChoseAction: { action: Schema.String },
})
export const RowEvent = UiSchema.TaggedEnum({
  Touched: { id: Schema.String, isDown: Schema.Boolean },
  OpenedLink: { href: Schema.String },
  Chose: { id: Schema.String, action: Schema.String },
})

/** The context menu on a message. */
export const rowActions = (isSelected: boolean): ReadonlyArray<Nitro.ContextAction> => [
  { id: 'select', title: isSelected ? 'Deselect' : 'Select', systemImage: 'checkmark.circle' },
  { id: 'reply', title: 'Reply', systemImage: 'arrowshape.turn.up.left' },
]

export const MessageRow = Nitro.component({
  name: 'ChatRow',
  props: Schema.Struct({ item: Row, index: Schema.Number }),
  model: Schema.Struct({}),
  message: RowMessage,
  events: RowEvent,
}).make({
  init: () => ({}),
  update: {
    PressedIn: $ => $.emit(RowEvent.Touched({ id: $.props.item.id, isDown: true })),
    PressedOut: $ => $.emit(RowEvent.Touched({ id: $.props.item.id, isDown: false })),
    OpenedLink: ($, { href }) => $.emit(RowEvent.OpenedLink({ href })),
    ChoseAction: ($, { action }) => $.emit(RowEvent.Chose({ id: $.props.item.id, action })),
  },
  view: h => {
    const row = h.props.item
    const isUser = row.role === 'user'
    const color = isUser ? Look.PAPER : Look.INK
    return h.pressable
      .testId(`row-${row.id}`)
      .layout({ paddingHorizontal: 12, paddingVertical: 5, alignItems: isUser ? 'flex-end' : 'stretch', gap: 4 })
      .on('pressIn', RowMessage.PressedIn())
      .on('pressOut', RowMessage.PressedOut())
      .contextMenu(row.hasMenu ? rowActions(row.isSelected) : [])
      .on('contextAction', ({ id }) => RowMessage.ChoseAction({ action: id }))
      .children(
        h.view
          .testId(`bubble-${row.id}`)
          .layout({ paddingHorizontal: 14, paddingVertical: 10, borderWidth: row.isSelected ? 2 : 0, ...(isUser ? { maxWidth: 300 } : {}) })
          .style({
            background: isUser ? Look.INK : Look.WASH,
            borderColor: Look.DIM,
            cornerRadius: 18,
            cornerCurve: 'continuous',
            opacity: row.isPressed ? 0.8 : 1,
          })
          .children(
            isUser
              ? h.text.testId(`text-${row.id}`).style({ fontSize: 16, lineHeight: 22, color }).children(row.text)
              : row.isWaiting
                ? row.shader
                  ? thinkingIndicator(h, { id: `thinking-${row.id}` })
                  : thinkingDots(h, `thinking-${row.id}`)
                : Markdown(h, {
                    key: 'text',
                    props: { id: row.id, text: row.text, isStreaming: row.isStreaming, color },
                    onEmit: { OpenedLink: ({ href }) => RowMessage.OpenedLink({ href }) },
                  }),
          ),
        row.note !== '' && h.text.testId(`note-${row.id}`).layout({ paddingHorizontal: 4 }).style(Look.small).children(row.note),
      )
  },
})

/**
 * Rows keep their object while nothing in them changed, so the list sends
 * the phone a new version only for rows that did.
 */
const keepRows = () => {
  let before = new Map<string, Row>()
  return (rows: ReadonlyArray<Row>): ReadonlyArray<Row> => {
    const next = new Map<string, Row>()
    const out = rows.map(row => {
      const old = before.get(row.id)
      const same =
        old !== undefined &&
        (Object.keys(row) as Array<keyof Row>).every(key => old[key] === row[key])
      const kept = same ? old : row
      next.set(row.id, kept)
      return kept
    })
    before = next
    return out
  }
}

// THE SCREEN

const ReplyStatus = Schema.Literals(['waiting', 'streaming', 'done', 'stopped', 'failed'])

const Reply = Schema.Struct({
  replyId: Schema.String,
  text: Schema.String,
  status: ReplyStatus,
  reason: Schema.String,
})
type Reply = typeof Reply.Type

const Attachment = Schema.Struct({ name: Schema.String, size: Schema.Number, type: Schema.String, uri: Schema.String })

/** Speech into the field: asking for the microphone, listening, or stopping (the final text is still to come). */
const Listening = Schema.Literals(['idle', 'asking', 'listening', 'stopping'])

const FollowState = Schema.Struct({ isFollowing: Schema.Boolean, isTouching: Schema.Boolean, turn: Schema.Number })

const Model = Schema.Struct({
  draft: Schema.String,
  isSending: Schema.Boolean,
  reply: Schema.NullOr(Reply),
  follow: FollowState,
  /** The row a finger is on, and which touch this is, for the hold timer. */
  touch: Schema.NullOr(Schema.Struct({ id: Schema.String, n: Schema.Number })),
  touches: Schema.Number,
  pressedId: Schema.NullOr(Schema.String),
  selectedId: Schema.NullOr(Schema.String),
  keyboardInset: Schema.Number,
  /** A line over the composer: why a message was not sent. Empty for none. */
  notice: Schema.String,
  listening: Listening,
  /** One speech session per press of Mic. */
  listenRun: Schema.Number,
  /** What was in the field when listening began; the words heard go after it. */
  speechBase: Schema.String,
  /** The file to send with the next message. */
  attachment: Schema.NullOr(Attachment),
})
type Model = typeof Model.Type

export const ChatMessages = UiSchema.TaggedEnum({
  ChangedDraft: { text: Schema.String },
  PressedSend: {},
  Sent: { replyId: Schema.String },
  FailedSend: { reason: Schema.String, text: Schema.String },
  GotPiece: { replyId: Schema.String, text: Schema.String, isDone: Schema.Boolean },
  FailedReply: { replyId: Schema.String, reason: Schema.String },
  PressedStop: {},
  TouchedRow: { id: Schema.String, isDown: Schema.Boolean },
  HeldRow: { id: Schema.String },
  PressedLatest: {},
  OpenedLink: { href: Schema.String },
  ChangedKeyboard: { inset: Schema.Number },
  ChoseRowAction: { id: Schema.String, action: Schema.String },
  // Speech
  PressedMic: {},
  GotMicrophone: { permission: Schema.String },
  Heard: { text: Schema.String, isFinal: Schema.Boolean },
  SpeechFailed: { message: Schema.String },
  // A file
  PressedAttach: {},
  PickedFile: { picked: Schema.NullOr(Attachment) },
  PickFailed: { message: Schema.String },
  PressedRemoveAttachment: {},
})
type ChatMessages = typeof ChatMessages.Type

export const ChatProps = Schema.Struct({
  /** Space under the composer when the keyboard is down: the phone's bottom safe area. */
  bottomInset: Schema.Number,
  /** How long a finger rests on a message to select it, in ms. Not used with the context menu. */
  holdMs: Schema.Number,
  /** How the phone draws the `shader` element. `none` (the default) shows the thinking dots. */
  shaderSupport: Schema.optional(ShaderSupport),
  /** Whether nitro-system's context menu is in the app. Default false: holding selects. */
  hasContextMenu: Schema.optional(Schema.Boolean),
})

const isStreaming = (reply: Reply | null): boolean => reply !== null && (reply.status === 'waiting' || reply.status === 'streaming')

const noteOf = (reply: Reply): string =>
  reply.status === 'stopped' ? 'Stopped.' : reply.status === 'failed' ? `The reply failed: ${reply.reason}` : ''

export interface RowOptions {
  /** The thinking indicator is the shader. Default false. */
  readonly shader?: boolean
  /** Messages have the context menu. Default false. */
  readonly hasMenu?: boolean
}

/** The history, then the reply being written if the history does not have it yet. */
export const rowsOf = (history: ReadonlyArray<ChatMessage>, model: Model, options: RowOptions = {}): Array<Row> => {
  const reply = model.reply
  const shared = { shader: options.shader ?? false, hasMenu: options.hasMenu ?? false }
  const rows: Array<Row> = history.map(message => ({
    ...shared,
    ...message,
    isStreaming: false,
    isWaiting: false,
    isSelected: model.selectedId === message.id,
    isPressed: model.pressedId === message.id,
    note: reply !== null && reply.replyId === message.id ? noteOf(reply) : '',
  }))
  if (reply !== null && !history.some(message => message.id === reply.replyId)) {
    rows.push({
      ...shared,
      id: reply.replyId,
      role: 'assistant',
      text: reply.text,
      isStreaming: isStreaming(reply),
      isWaiting: reply.status === 'waiting',
      isSelected: model.selectedId === reply.replyId,
      isPressed: model.pressedId === reply.replyId,
      note: noteOf(reply),
    })
  }
  return rows
}

/** The playground shows one Chat screen at a time, so one memory of rows is enough. */
const stableRows = keepRows()

const keyboard = Subscription.make('Chat/keyboard', [], () =>
  Stream.callback<ChatMessages, never, Nitro.Host>(queue =>
    Effect.gen(function* () {
      const { natives } = yield* Nitro.Host
      const board = natives.keyboard
      if (board === undefined) return
      Queue.offerUnsafe(queue, ChatMessages.ChangedKeyboard({ inset: board.inset }))
      yield* Effect.acquireRelease(
        Effect.sync(() => board.onInsetChanged(inset => Queue.offerUnsafe(queue, ChatMessages.ChangedKeyboard({ inset })))),
        listening => Effect.sync(() => listening.remove()),
      )
    }),
  ),
)

/** Selects the row once the finger has rested on it for `ms`. A new touch is a new timer. */
const holdTimer = (touch: { readonly id: string; readonly n: number }, ms: number) =>
  Subscription.make('Chat/hold', [touch.n], () =>
    Stream.fromEffect(Effect.as(Effect.sleep(ms), ChatMessages.HeldRow({ id: touch.id }))),
  )

/** One speech session per press of Mic. Taking it off (Send, leaving the screen) cancels it. */
const listening = (run: number) =>
  Subscription.make('Chat/listen', [run], () =>
    Stream.unwrap(
      Effect.map(Effect.service(Speech), speech =>
        speech.listen().pipe(
          Stream.map(heard => ChatMessages.Heard(heard)),
          Stream.catchTag('SpeechError', error => Stream.make(ChatMessages.SpeechFailed({ message: error.message }))),
        ),
      ),
    ),
  )

/** The words heard, after what was typed before. */
const withSpeech = (base: string, heard: string): string => (base.trim() === '' ? heard : `${base.trimEnd()} ${heard}`)

/** A message quoted for a reply: each line after `> `. */
export const quoted = (text: string): string =>
  text
    .split('\n')
    .map(line => `> ${line}`)
    .join('\n')

const usesShader = (support: typeof ShaderSupport.Type | undefined): boolean => support !== undefined && support !== 'none'

const streamReply = (replyId: string) =>
  StreamReply.make({ replyId }).pipe(
    Command.match({
      onSuccess: ({ text, isDone }) => ChatMessages.GotPiece({ replyId, text, isDone }),
      onFailure: error => ChatMessages.FailedReply({ replyId, reason: error.reason }),
    }),
  )

export const Chat = Nitro.component({
  name: 'Chat',
  props: ChatProps,
  model: Model,
  message: ChatMessages,
  queries: {
    history: { query: ChatHistory, args: () => ({}) },
  },
}).make({
  init: () => ({
    draft: '',
    isSending: false,
    reply: null,
    follow: Follow.initial,
    touch: null,
    touches: 0,
    pressedId: null,
    selectedId: null,
    keyboardInset: 0,
    notice: '',
    listening: 'idle' as const,
    listenRun: 0,
    speechBase: '',
    attachment: null,
  }),
  update: {
    ChangedDraft: ($, { text }) => $.evolve({ draft: text, notice: '' }),
    PressedSend: $ => {
      const typed = $.model.draft.trim()
      const file = $.model.attachment
      const text = [typed, file === null ? '' : attachmentLine(file.name, fileSize(file.size))].filter(part => part !== '').join('\n\n')
      const history = $.queries.history
      if (text === '' || $.model.isSending || isStreaming($.model.reply) || !AsyncResult.isSuccess(history)) return $.model
      // The history grows by one with every message sent, so its length makes a new id.
      const id = `user-${history.value.length}`
      // Listening stops with the send: its Subscription goes, which cancels the session.
      return $.evolve({
        draft: '',
        attachment: null,
        listening: 'idle' as const,
        isSending: true,
        notice: '',
        follow: Follow.resumed,
      }).run(
        SendChat.make({ id, text }).pipe(
          Command.match({
            onSuccess: ({ replyId }) => ChatMessages.Sent({ replyId }),
            onFailure: error => ChatMessages.FailedSend({ reason: error.reason, text }),
          }),
        ),
      )
    },
    Sent: ($, { replyId }) =>
      $.evolve({ isSending: false, reply: { replyId, text: '', status: 'waiting' as const, reason: '' } }).run(streamReply(replyId)),
    // The message comes back to the field, so nothing typed is lost.
    FailedSend: ($, { reason, text }) =>
      $.evolve({ isSending: false, notice: `Not sent: ${reason}`, draft: draft => (draft === '' ? text : draft) }),
    GotPiece: ($, { replyId, text, isDone }) => {
      const reply = $.model.reply
      if (reply === null || reply.replyId !== replyId || !isStreaming(reply)) return $.model
      return $.evolve({
        reply: { ...reply, text: reply.text + text, status: isDone ? ('done' as const) : ('streaming' as const) },
      })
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
    TouchedRow: ($, { id, isDown }) =>
      isDown
        ? $.evolve({
            follow: Follow.touched,
            // With the context menu, the long press is the menu's: no hold timer.
            touch: $.props.hasContextMenu === true ? null : { id, n: $.model.touches + 1 },
            touches: n => n + 1,
            pressedId: id,
          })
        : $.evolve({ follow: Follow.released, touch: null, pressedId: null }),
    HeldRow: ($, { id }) =>
      $.model.touch?.id !== id ? $.model : $.evolve({ selectedId: selected => (selected === id ? null : id), touch: null }),
    PressedLatest: $ => $.evolve({ follow: Follow.resumed }),
    OpenedLink: ($, { href }) => $.run(OpenLink.make({ href }).pipe(Command.asNoop)),
    ChangedKeyboard: ($, { inset }) => (inset === $.model.keyboardInset ? $.model : $.evolve({ keyboardInset: inset })),
    ChoseRowAction: ($, { id, action }) => {
      if (action === 'select') return $.evolve({ selectedId: selected => (selected === id ? null : id) })
      const history = $.queries.history
      const reply = $.model.reply
      const text = AsyncResult.isSuccess(history)
        ? (history.value.find(message => message.id === id)?.text ?? (reply?.replyId === id ? reply.text : undefined))
        : undefined
      if (action !== 'reply' || text === undefined) return $.model
      return $.evolve({ draft: draft => `${quoted(text)}\n\n${draft}`, notice: '' })
    },
    PressedMic: $ => {
      switch ($.model.listening) {
        case 'listening':
          return $.evolve({ listening: 'stopping' as const }).run(StopListening.make().pipe(Command.asNoop))
        case 'idle':
          return $.evolve({ listening: 'asking' as const, notice: '' }).run(
            AskMicrophone.make().pipe(Command.map(permission => ChatMessages.GotMicrophone({ permission }))),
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
    PressedAttach: $ =>
      $.run(
        PickDocument.make().pipe(
          Command.match({
            onSuccess: picked => ChatMessages.PickedFile({ picked }),
            onFailure: message => ChatMessages.PickFailed({ message }),
          }),
        ),
      ),
    // A cancel keeps the file there was.
    PickedFile: ($, { picked }) => (picked === null ? $.model : $.evolve({ attachment: () => picked, notice: '' })),
    PickFailed: ($, { message }) => $.evolve({ notice: () => message }),
    PressedRemoveAttachment: $ => $.evolve({ attachment: null }),
  },
  subscriptions: ({ model, props }) => [
    keyboard,
    model.touch !== null && holdTimer(model.touch, props.holdMs),
    (model.listening === 'listening' || model.listening === 'stopping') && listening(model.listenRun),
  ],
  view: (h, model) => {
    const history = h.queries.history
    const options = { shader: usesShader(h.props.shaderSupport), hasMenu: h.props.hasContextMenu === true }
    const rows = stableRows(AsyncResult.isSuccess(history) ? rowsOf(history.value, model, options) : [])
    const newest = rows[rows.length - 1]?.id
    const streaming = isStreaming(model.reply)
    const canSend = (model.draft.trim() !== '' || model.attachment !== null) && !model.isSending && AsyncResult.isSuccess(history)
    const isListening = model.listening === 'listening' || model.listening === 'stopping'
    const notice = isListening ? 'Listening. Press Mic again to stop.' : model.notice
    const conversation = AsyncResult.isSuccess(history)
      ? rows.length === 0
        ? h.view
            .layout({ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 })
            .children(h.text.testId('chat-empty').style({ ...Look.small, textAlign: 'center' }).children('Ask about training, recovery or the week ahead.'))
        : h.list
            .testId('chat-list')
            .rows({ items: rows, key: row => row.id, row: MessageRow, estimatedHeight: 80 })
            .set({ anchor: Follow.anchorOf(model.follow, newest) })
            .on('rowEvent', event => {
              const tagged = event as typeof RowEvent.Type
              switch (tagged._tag) {
                case 'Touched':
                  return ChatMessages.TouchedRow({ id: tagged.id, isDown: tagged.isDown })
                case 'Chose':
                  return ChatMessages.ChoseRowAction({ id: tagged.id, action: tagged.action })
                default:
                  return ChatMessages.OpenedLink({ href: tagged.href })
              }
            })
      : h.view
          .layout({ flex: 1, justifyContent: 'center', alignItems: 'center' })
          .children(
            h.text
              .testId('chat-status')
              .style(Look.small)
              .children(AsyncResult.isFailure(history) ? 'The chat could not be loaded.' : 'Loading the chat'),
          )
    return h.view
      .testId('chat')
      .layout({ flex: 1, paddingBottom: h.props.bottomInset + model.keyboardInset })
      .children(
        conversation,
        h.view.layout({ paddingHorizontal: 12, gap: 6 }).children(
          !model.follow.isFollowing &&
            rows.length > 0 &&
            h.view.layout({ alignItems: 'center' }).children(
              h.pressable
                .testId('chat-latest')
                .layout({ paddingVertical: 6, paddingHorizontal: 14, borderWidth: 1 })
                .style({ background: Look.PAPER, borderColor: Look.LINE, cornerRadius: 16 })
                .pressedStyle({ background: Look.WASH })
                .on('press', ChatMessages.PressedLatest())
                .children(h.text.style({ ...Look.small, color: Look.INK }).children('Latest')),
            ),
          notice !== '' && h.text.testId('chat-notice').style(Look.small).children(notice),
          model.attachment !== null &&
            h.view
              .testId('composer-attachment')
              .layout({ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, paddingLeft: 12, borderWidth: 1 })
              .style({ background: Look.PAPER, borderColor: Look.LINE, cornerRadius: 16 })
              .children(
                h.text
                  .testId('composer-attachment-name')
                  .style({ ...Look.small, color: Look.INK })
                  .children(`${model.attachment.name}, ${fileSize(model.attachment.size)}`),
                h.pressable
                  .testId('composer-attachment-remove')
                  .layout({ paddingHorizontal: 10, paddingVertical: 6 })
                  .pressedStyle({ opacity: 0.5 })
                  .on('press', ChatMessages.PressedRemoveAttachment())
                  .children(h.text.style(Look.small).children('Remove')),
              ),
          h.glass
            .testId('composer')
            .layout({ flexDirection: 'row', alignItems: 'flex-end', padding: 6, gap: 6, marginBottom: 6 })
            .style({ cornerRadius: 24, cornerCurve: 'continuous' })
            .set({ glassEffect: 'regular' })
            .children(
              roundButton(h, 'composer-attach', '+', ChatMessages.PressedAttach(), false),
              h.textInput
                .testId('composer-field')
                .set({ multiline: true })
                .layout({ flex: 1, minHeight: 36, maxHeight: 132, paddingHorizontal: 10, paddingVertical: 8 })
                .placeholder('Message')
                .value(model.draft)
                .on('changeText', ({ text }) => ChatMessages.ChangedDraft({ text })),
              roundButton(h, 'composer-mic', 'Mic', ChatMessages.PressedMic(), isListening),
              streaming
                ? sendButton(h, 'composer-stop', 'Stop', ChatMessages.PressedStop(), true)
                : sendButton(h, 'composer-send', 'Send', ChatMessages.PressedSend(), canSend),
            ),
        ),
      )
  },
})

const sendButton = (h: Nitro.H<ChatMessages>, id: string, text: string, message: ChatMessages, isOn: boolean) =>
  h.pressable
    .testId(id)
    .layout({ height: 36, paddingHorizontal: 14, justifyContent: 'center' })
    .style({ background: Look.INK, cornerRadius: 18, opacity: isOn ? 1 : 0.3 })
    .pressedStyle({ opacity: 0.7 })
    .on('press', message)
    .children(h.text.style({ fontSize: 15, fontWeight: 'semibold', color: Look.PAPER }).children(text))

/** A small round button in the composer. `isOn` fills it, as Mic is while it listens. */
const roundButton = (h: Nitro.H<ChatMessages>, id: string, text: string, message: ChatMessages, isOn: boolean) =>
  h.pressable
    .testId(id)
    .layout({ minWidth: 36, height: 36, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'center' })
    .style({ background: isOn ? Look.INK : Look.WASH, cornerRadius: 18 })
    .pressedStyle({ opacity: 0.7 })
    .on('press', message)
    .children(
      h.text
        .testId(`${id}-label`)
        .style({ fontSize: 15, fontWeight: 'semibold', color: isOn ? Look.PAPER : Look.INK })
        .children(text),
    )
