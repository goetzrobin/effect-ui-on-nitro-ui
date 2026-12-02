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
 * - Scrolling is native (`nitro-chat-scroll`, through the `ScrollChat`
 *   Mount): the list opens at its end; Send pins the sent message to the
 *   top and leaves room under it for the reply, which grows into that room
 *   while nothing moves; Latest floats over the list, always there, and
 *   fades in when the end is well out of view (`follow.ts`).
 * - With nitro-system's context menu (iOS), a long press on a message
 *   opens the menu: Select (or Deselect) and Reply, which quotes the
 *   message into the composer. Without it, UIKit's half-second long press
 *   selects the message: it gets a border, and holding it again lets it
 *   go. A row has nothing else: no press that begins at once, which would
 *   take the touch before the list could scroll. There is nothing to do with a
 *   selected message yet: Nitro UI has no pasteboard to copy to.
 * - Mic (nitro-system's Speech): the words fill the field as they are
 *   heard, after anything already typed. The final text stays for the
 *   person to send. A second press stops listening; sending stops it too.
 * - Attach (nitro-system's Documents): the picked file shows as a chip over
 *   the field. Sending adds an attachment line to the message (`rpc.ts`).
 * - The composer rides the keyboard: the scroll module moves its dock
 *   natively, in step with the keyboard, and pads the list. Where the
 *   module cannot (Android for now), the screen's bottom padding is the
 *   keyboard's inset, which Nitro UI reports on every frame.
 */
import { Command, Component, Mount, Subscription, UiSchema } from '@effect/ui'
import { Effect, Queue, Schema, Stream } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { ChatScroller } from 'nitro-chat-scroll/effect'
import { Speech } from 'nitro-system/effect'

import * as Nitro from '../../src/Nitro.ts'
import { AnimationCurve } from '../../src/nitro/types.ts'
import { ShaderSupport } from '../breathing.ts'
import * as Look from '../look.ts'
import { AskMicrophone, fileSize, PickDocument, StopListening } from '../system.ts'
import { thinkingIndicator } from '../thinking.ts'
import { ChatHistory, OpenLink, SendChat, StreamReply } from './data.ts'
import * as Follow from './follow.ts'
import { BODY_LINE, Markdown, MarkdownEvents } from './markdownView.ts'
import { attachmentLine, type ChatMessage } from './rpc.ts'
import { thinkingDots } from './thinkingDots.ts'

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
  /** A line under the message: why a reply stopped. Empty for none. */
  note: Schema.String,
  /** Draw the thinking indicator with the shader view, not the dots. */
  shader: Schema.Boolean,
  /** The message has the context menu (Select, Reply). */
  hasMenu: Schema.Boolean,
})
type Row = typeof Row.Type

const RowMessage = UiSchema.TaggedEnum({
  Held: {},
  OpenedLink: { href: Schema.String },
  ChoseAction: { action: Schema.String },
})
export const RowEvent = UiSchema.TaggedEnum({
  Held: { id: Schema.String },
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
    Held: $ => $.emit(RowEvent.Held({ id: $.props.item.id })),
    OpenedLink: ($, { href }) => $.emit(RowEvent.OpenedLink({ href })),
    ChoseAction: ($, { action }) => $.emit(RowEvent.Chose({ id: $.props.item.id, action })),
  },
  view: h => {
    const row = h.props.item
    const isUser = row.role === 'user'
    const color = isUser ? Look.PAPER : Look.INK
    // A row has no press of its own: a recogniser that begins at once would
    // take the touch before the list could scroll. With the menu, its
    // interaction is the only one; without it, UIKit's half-second long
    // press, which fails as soon as the finger moves.
    const row_ = h.pressable
      .testId(`row-${row.id}`)
      .layout({ paddingHorizontal: 12, paddingVertical: 5, alignItems: isUser ? 'flex-end' : 'stretch', gap: 4 })
    const held = row.hasMenu
      ? row_.contextMenu(rowActions(row.isSelected)).on('contextAction', ({ id }) => RowMessage.ChoseAction({ action: id }))
      : row_.on('longPress', RowMessage.Held())
    return held.children(
        h.view
          .testId(`bubble-${row.id}`)
          .layout({ paddingHorizontal: 14, paddingVertical: 10, borderWidth: row.isSelected ? 2 : 0, ...(isUser ? { maxWidth: 300 } : {}) })
          .style({
            background: isUser ? Look.INK : Look.WASH,
            borderColor: Look.DIM,
            cornerRadius: 18,
            cornerCurve: 'continuous',
          })
          .children(
            isUser
              ? h.text.testId(`text-${row.id}`).style({ fontSize: 16, lineHeight: 22, color }).children(row.text)
              : row.isWaiting
                ? // One line of reply text tall, so the first word does not change the row's height.
                  h.view
                    .layout({ height: BODY_LINE, justifyContent: 'center' })
                    .children(
                      row.shader ? thinkingIndicator(h, { id: `thinking-${row.id}` }) : thinkingDots(h, `thinking-${row.id}`),
                    )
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

const PinState = Schema.Struct({ id: Schema.String, index: Schema.Number, turn: Schema.Number })
const FollowState = Schema.Struct({ pin: Schema.NullOr(PinState), jumps: Schema.Number, isAtBottom: Schema.Boolean })

const Model = Schema.Struct({
  draft: Schema.String,
  isSending: Schema.Boolean,
  reply: Schema.NullOr(Reply),
  follow: FollowState,
  selectedId: Schema.NullOr(Schema.String),
  keyboardInset: Schema.Number,
  /** The scroll module moves the composer for the keyboard, so the screen does not pad for it. */
  nativeKeyboard: Schema.Boolean,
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
  HeldRow: { id: Schema.String },
  PressedLatest: {},
  OpenedLink: { href: Schema.String },
  ChangedKeyboard: { inset: Schema.Number },
  AttachedScroll: { handlesKeyboard: Schema.Boolean },
  Scrolled: { isAtBottom: Schema.Boolean },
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

/** The node with this testID under `node`, itself included. */
const findNode = (node: Nitro.Node, id: string): Nitro.Node | undefined => {
  if (node.testID === id) return node
  for (const child of node.children) {
    const found = findNode(child, id)
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * Hands the list and the composer's dock to the scroll module
 * (`nitro-chat-scroll`) for as long as the screen is there, and Latest to
 * be lifted with the dock for the keyboard. A new pin in the args scrolls
 * that message to the top; a new jump scrolls to the end. The module's
 * reports go through `Follow.watched` and come back as `Scrolled` only when
 * Latest should show or hide, so scrolling draws nothing.
 */
const ScrollChat = Mount.makeStream(
  'Chat/scroll',
  { args: { pin: Schema.NullOr(PinState), jumps: Schema.Number } },
  (node: Nitro.Node, first, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const host = yield* Nitro.Host
        const scroller = yield* ChatScroller
        const list = findNode(node, 'chat-list')
        const dock = findNode(node, 'chat-dock')
        const latest = findNode(node, 'chat-latest')
        const listView = list === undefined ? undefined : host.viewOf(list)
        const dockView = dock === undefined ? undefined : host.viewOf(dock)
        const latestView = latest === undefined ? undefined : host.viewOf(latest)
        if (listView === undefined || dockView === undefined) return Stream.empty
        const handle = yield* scroller.attach(listView, dockView)
        if (latestView !== undefined) yield* handle.lift(latestView)
        let before: Pick<Follow.Follow, 'pin' | 'jumps'> = first
        let watch = Follow.watching
        let contentHeight = 0
        const commands = changes.pipe(
          Stream.mapEffect(args =>
            Effect.gen(function* () {
              const { pin, jump } = Follow.commandsBetween(before, args)
              before = args
              // The update has hidden Latest already; it stays hidden on the way.
              if (pin !== undefined || jump) watch = Follow.headed(contentHeight, pin !== undefined)
              if (pin !== undefined) yield* handle.pin(pin.id, pin.index)
              if (jump) yield* handle.scrollToBottom(true)
            }),
          ),
          Stream.drain,
        )
        const reports = handle.changes.pipe(
          Stream.map(state => {
            contentHeight = state.contentHeight
            const was = watch.isAtBottom
            watch = Follow.watched(watch, state)
            return watch.isAtBottom === was ? undefined : ChatMessages.Scrolled({ isAtBottom: watch.isAtBottom })
          }),
          Stream.filter(message => message !== undefined),
        )
        return Stream.make(ChatMessages.AttachedScroll({ handlesKeyboard: scroller.handlesKeyboard })).pipe(
          Stream.concat(Stream.merge(reports, commands)),
        )
      }),
    ),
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
    selectedId: null,
    keyboardInset: 0,
    nativeKeyboard: false,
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
      // Its row comes after every row there is now.
      const index = rowsOf(history.value, $.model).length
      // Listening stops with the send: its Subscription goes, which cancels the session.
      return $.evolve({
        draft: '',
        attachment: null,
        listening: 'idle' as const,
        isSending: true,
        notice: '',
        follow: follow => Follow.sent(follow, id, index),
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
    HeldRow: ($, { id }) => $.evolve({ selectedId: selected => (selected === id ? null : id) }),
    PressedLatest: $ => $.evolve({ follow: Follow.jumped }),
    AttachedScroll: ($, { handlesKeyboard }) => $.evolve({ nativeKeyboard: handlesKeyboard }),
    Scrolled: ($, { isAtBottom }) =>
      isAtBottom === $.model.follow.isAtBottom ? $.model : $.evolve({ follow: follow => Follow.scrolled(follow, isAtBottom) }),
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
  subscriptions: ({ model }) => [
    !model.nativeKeyboard && keyboard,
    (model.listening === 'listening' || model.listening === 'stopping') && listening(model.listenRun),
  ],
  view: (h, model) => {
    const history = h.queries.history
    const options = { shader: usesShader(h.props.shaderSupport), hasMenu: h.props.hasContextMenu === true }
    const rows = stableRows(AsyncResult.isSuccess(history) ? rowsOf(history.value, model, options) : [])
    const streaming = isStreaming(model.reply)
    const canSend = (model.draft.trim() !== '' || model.attachment !== null) && !model.isSending && AsyncResult.isSuccess(history)
    const isListening = model.listening === 'listening' || model.listening === 'stopping'
    const notice = isListening ? 'Listening. Press Mic again to stop.' : model.notice
    // The list is always there, so the scroll module keeps hold of the same
    // one; with no rows it takes no room and a line says why.
    const status = rows.length > 0
      ? undefined
      : AsyncResult.isSuccess(history)
        ? h.text.testId('chat-empty').style({ ...Look.small, textAlign: 'center' }).children('Ask about training, recovery or the week ahead.')
        : h.text
            .testId('chat-status')
            .style(Look.small)
            .children(AsyncResult.isFailure(history) ? 'The chat could not be loaded.' : 'Loading the chat')
    return h.view
      .testId('chat')
      .layout({ flex: 1, paddingBottom: h.props.bottomInset + (model.nativeKeyboard ? 0 : model.keyboardInset) })
      .onMount(ScrollChat({ pin: model.follow.pin, jumps: model.follow.jumps }))
      .children(
        // The list, and Latest floating over its bottom edge. Latest is out of
        // the flex flow and always there, shown and hidden by its opacity, so
        // it never changes the list's height (`latestButton`).
        h.view.testId('chat-body').layout({ flex: rows.length > 0 ? 1 : 0 }).children(
          h.list
            .testId('chat-list')
            .layout({ flex: 1 })
            .rows({ items: rows, key: row => row.id, row: MessageRow, estimatedHeight: 80 })
            .on('rowEvent', event => {
              const tagged = event as typeof RowEvent.Type
              switch (tagged._tag) {
                case 'Held':
                  return ChatMessages.HeldRow({ id: tagged.id })
                case 'Chose':
                  return ChatMessages.ChoseRowAction({ id: tagged.id, action: tagged.action })
                default:
                  return ChatMessages.OpenedLink({ href: tagged.href })
              }
            }),
          latestButton(h, Follow.showsLatest(model.follow, rows.length)),
        ),
        // Always there, empty and 0 tall beside rows: a child that comes and
        // goes would shift the dock to another native view.
        h.view
          .layout(status === undefined ? { height: 0 } : { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 })
          .children(status),
        // The dock: the scroll module moves it up with the keyboard.
        h.view.testId('chat-dock').layout({ paddingHorizontal: 12, gap: 6 }).children(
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

/**
 * Fades Latest in and out with `View.animate`. Its opacity is the Mount's
 * alone: the element's style starts it at 0 and never changes.
 */
const FadeLatest = Mount.make('Chat/fadeLatest', { args: { shows: Schema.Boolean } }, (node: Nitro.Node, first, changes) =>
  Effect.gen(function* () {
    const view = (yield* Nitro.Host).viewOf(node)
    if (view === undefined) return Component.noop
    view.opacity = first.shows ? 1 : 0
    let shows = first.shows
    yield* Stream.runForEach(changes, next =>
      Effect.sync(() => {
        if (next.shows === shows) return
        shows = next.shows
        view.animate(0.18, AnimationCurve.EaseOut, () => {
          view.opacity = next.shows ? 1 : 0
        }).startAnimation()
      }),
    )
    return yield* Effect.never
  }),
)

/**
 * Latest: over the bottom of the list, centred, out of the flex flow. It is
 * always in the tree; hidden, it is see-through and takes no touches. The
 * scroll module lifts it with the dock for the keyboard.
 */
const latestButton = (h: Nitro.H<ChatMessages>, shows: boolean) =>
  h.pressable
    .testId('chat-latest')
    .layout({ position: 'absolute', bottom: 8, alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 14, borderWidth: 1 })
    .style({ background: Look.PAPER, borderColor: Look.LINE, cornerRadius: 16, opacity: 0 })
    .set({ isUserInteractionEnabled: shows })
    .pressedStyle({ background: Look.WASH })
    .onMount(FadeLatest({ shows }))
    .on('press', ChatMessages.PressedLatest())
    .children(h.text.style({ ...Look.small, color: Look.INK }).children('Latest'))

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
