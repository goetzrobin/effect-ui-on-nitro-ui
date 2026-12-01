/**
 * Chat: a conversation in the native list, a Liquid Glass composer that
 * rides on the keyboard, and replies that stream in as markdown.
 *
 * - The history is the `ChatHistory` query. Sending is the `SendChat`
 *   Command, and the reply is the `StreamReply` Stream Command, one
 *   Message per piece. Stop interrupts it. See `data.ts`.
 * - Until the first word, the reply shows the thinking dots
 *   (`thinking.ts`). Then its text is drawn by `Markdown`, which draws
 *   again only the last block as words arrive.
 * - The list keeps the newest message's bottom edge in view while it
 *   follows (`follow.ts`). A finger on the conversation stops that;
 *   sending or Latest starts it again.
 * - Holding a message for half a second selects it: it gets a border.
 *   Holding it again lets it go. There is nothing to do with a selected
 *   message yet: Nitro UI has no pasteboard to copy to.
 * - The composer sits above the keyboard: the screen's bottom padding is
 *   the keyboard's inset, which Nitro UI reports on every frame while the
 *   keyboard moves.
 */
import { Command, Subscription, UiSchema } from '@effect/ui'
import { Effect, Queue, Schema, Stream } from 'effect'
import { AsyncResult } from 'effect/reactivity'

import * as Nitro from '../../src/Nitro.ts'
import * as Look from '../look.ts'
import { ChatHistory, OpenLink, SendChat, StreamReply } from './data.ts'
import * as Follow from './follow.ts'
import { Markdown, MarkdownEvents } from './markdownView.ts'
import type { ChatMessage } from './rpc.ts'
import { thinking } from './thinking.ts'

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
})
type Row = typeof Row.Type

const RowMessage = UiSchema.TaggedEnum({
  PressedIn: {},
  PressedOut: {},
  OpenedLink: { href: Schema.String },
})
export const RowEvent = UiSchema.TaggedEnum({
  Touched: { id: Schema.String, isDown: Schema.Boolean },
  OpenedLink: { href: Schema.String },
})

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
                ? thinking(h, `thinking-${row.id}`)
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
})
type ChatMessages = typeof ChatMessages.Type

export const ChatProps = Schema.Struct({
  /** Space under the composer when the keyboard is down: the phone's bottom safe area. */
  bottomInset: Schema.Number,
  /** How long a finger rests on a message to select it, in ms. */
  holdMs: Schema.Number,
})

const isStreaming = (reply: Reply | null): boolean => reply !== null && (reply.status === 'waiting' || reply.status === 'streaming')

const noteOf = (reply: Reply): string =>
  reply.status === 'stopped' ? 'Stopped.' : reply.status === 'failed' ? `The reply failed: ${reply.reason}` : ''

/** The history, then the reply being written if the history does not have it yet. */
export const rowsOf = (history: ReadonlyArray<ChatMessage>, model: Model): Array<Row> => {
  const reply = model.reply
  const rows: Array<Row> = history.map(message => ({
    ...message,
    isStreaming: false,
    isWaiting: false,
    isSelected: model.selectedId === message.id,
    isPressed: model.pressedId === message.id,
    note: reply !== null && reply.replyId === message.id ? noteOf(reply) : '',
  }))
  if (reply !== null && !history.some(message => message.id === reply.replyId)) {
    rows.push({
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
  }),
  update: {
    ChangedDraft: ($, { text }) => $.evolve({ draft: text, notice: '' }),
    PressedSend: $ => {
      const text = $.model.draft.trim()
      const history = $.queries.history
      if (text === '' || $.model.isSending || isStreaming($.model.reply) || !AsyncResult.isSuccess(history)) return $.model
      // The history grows by one with every message sent, so its length makes a new id.
      const id = `user-${history.value.length}`
      return $.evolve({ draft: '', isSending: true, notice: '', follow: Follow.resumed }).run(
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
            touch: { id, n: $.model.touches + 1 },
            touches: n => n + 1,
            pressedId: id,
          })
        : $.evolve({ follow: Follow.released, touch: null, pressedId: null }),
    HeldRow: ($, { id }) =>
      $.model.touch?.id !== id ? $.model : $.evolve({ selectedId: selected => (selected === id ? null : id), touch: null }),
    PressedLatest: $ => $.evolve({ follow: Follow.resumed }),
    OpenedLink: ($, { href }) => $.run(OpenLink.make({ href }).pipe(Command.asNoop)),
    ChangedKeyboard: ($, { inset }) => (inset === $.model.keyboardInset ? $.model : $.evolve({ keyboardInset: inset })),
  },
  subscriptions: ({ model, props }) => [keyboard, model.touch !== null && holdTimer(model.touch, props.holdMs)],
  view: (h, model) => {
    const history = h.queries.history
    const rows = stableRows(AsyncResult.isSuccess(history) ? rowsOf(history.value, model) : [])
    const newest = rows[rows.length - 1]?.id
    const streaming = isStreaming(model.reply)
    const canSend = model.draft.trim() !== '' && !model.isSending && AsyncResult.isSuccess(history)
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
              return tagged._tag === 'Touched'
                ? ChatMessages.TouchedRow({ id: tagged.id, isDown: tagged.isDown })
                : ChatMessages.OpenedLink({ href: tagged.href })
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
          model.notice !== '' && h.text.testId('chat-notice').style(Look.small).children(model.notice),
          h.glass
            .testId('composer')
            .layout({ flexDirection: 'row', alignItems: 'flex-end', padding: 6, gap: 6, marginBottom: 6 })
            .style({ cornerRadius: 24, cornerCurve: 'continuous' })
            .set({ glassEffect: 'regular' })
            .children(
              h.textInput
                .testId('composer-field')
                .set({ multiline: true })
                .layout({ flex: 1, minHeight: 36, maxHeight: 132, paddingHorizontal: 10, paddingVertical: 8 })
                .placeholder('Message')
                .value(model.draft)
                .on('changeText', ({ text }) => ChatMessages.ChangedDraft({ text })),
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
