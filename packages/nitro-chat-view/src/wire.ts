/**
 * The wire between JavaScript and the native chat view.
 *
 * JavaScript holds messages as the markdown parser's blocks. The view gets
 * them as compact JSON, decoded once per call on the native side
 * (`ios/ChatWire.swift`, `android/.../ChatWire.kt`). Keys are short
 * because a streamed reply sends its tail on every piece.
 *
 * `planChat` compares the last list of messages with the new one and says
 * which calls to make:
 *
 * - `setMessages` when a message was added, removed or moved: the whole
 *   list. The native list diffs it by id and keeps cells that did not change.
 * - `appendToMessage` when a message's leading blocks are the same objects
 *   as before (the streaming parser keeps settled blocks by object): only
 *   the blocks after them.
 * - `setMessage` for any other change to one message.
 *
 * Nothing here touches native code, so it runs in Node.
 */

// THE PARSER'S SHAPE

/** A run of text in one style, as `playground/chat/markdown.ts` makes it. */
export interface MdRun {
  readonly text: string
  readonly bold?: true | undefined
  readonly italic?: true | undefined
  readonly code?: true | undefined
  readonly href?: string | undefined
}

/** A block, as `playground/chat/markdown.ts` makes it. */
export type MdBlock =
  | { readonly _tag: 'Paragraph'; readonly key: string; readonly runs: ReadonlyArray<MdRun> }
  | { readonly _tag: 'Heading'; readonly key: string; readonly level: number; readonly runs: ReadonlyArray<MdRun> }
  | {
      readonly _tag: 'List'
      readonly key: string
      readonly ordered: boolean
      readonly start: number
      readonly items: ReadonlyArray<ReadonlyArray<MdBlock>>
    }
  | { readonly _tag: 'Code'; readonly key: string; readonly lang: string; readonly code: string; readonly isClosed: boolean }
  | { readonly _tag: 'Quote'; readonly key: string; readonly blocks: ReadonlyArray<MdBlock> }
  | { readonly _tag: 'Rule'; readonly key: string }

/**
 * - `waiting`: no word yet; the view shows the thinking row.
 * - `streaming`: words are arriving.
 * - `done`: complete.
 */
export type ChatStatus = 'waiting' | 'streaming' | 'done'

/**
 * A picked image or file. The view draws images as thumbnails and files as
 * a card, and previews either with Quick Look from `uri`.
 */
export interface ChatAttachment {
  readonly id: string
  readonly kind: 'image' | 'file'
  /** The file's name, such as `Plan.pdf`. */
  readonly name: string
  /** Bytes. */
  readonly size: number
  /** A `file://` URL to a copy the app may read. */
  readonly uri: string
  /** An image's size in pixels; 0 when unknown or not an image. */
  readonly width?: number | undefined
  readonly height?: number | undefined
}

/** What the person said about a reply. */
export type ChatFeedback = 'good' | 'bad'

/** One message as JavaScript gives it to the view. */
export interface ChatMessageInput {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly status: ChatStatus
  readonly blocks: ReadonlyArray<MdBlock>
  /** A line under the message, such as why a reply stopped. */
  readonly note?: string | undefined
  /** Images and files sent with the message. Keep the same array between draws when they did not change. */
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined
  /** The feedback chosen for a reply; its action row shows it. */
  readonly feedback?: ChatFeedback | undefined
}

// THE WIRE

/** `t` text; `b` bold, `i` italic, `c` code: 1 when on, left out when off; `h` a link's address. */
export interface WireRun {
  readonly t: string
  readonly b?: 1
  readonly i?: 1
  readonly c?: 1
  readonly h?: string
}

export type WireBlock =
  | { readonly k: 'p'; readonly runs: ReadonlyArray<WireRun> }
  | { readonly k: 'h'; readonly level: number; readonly runs: ReadonlyArray<WireRun> }
  | { readonly k: 'list'; readonly ordered: boolean; readonly start: number; readonly items: ReadonlyArray<ReadonlyArray<WireBlock>> }
  | { readonly k: 'code'; readonly lang: string; readonly code: string }
  | { readonly k: 'quote'; readonly blocks: ReadonlyArray<WireBlock> }
  | { readonly k: 'rule' }

/** `w`, `h`: an image's size in pixels, left out when unknown. */
export interface WireAttachment {
  readonly id: string
  readonly kind: 'image' | 'file'
  readonly name: string
  readonly size: number
  readonly uri: string
  readonly w?: number
  readonly h?: number
}

/** `att` the attachments and `fb` the feedback, both left out when there are none. */
export interface WireMessage {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly status: ChatStatus
  readonly note: string
  readonly blocks: ReadonlyArray<WireBlock>
  readonly att?: ReadonlyArray<WireAttachment>
  readonly fb?: ChatFeedback
}

/** What `appendToMessage` carries: keep the first `keep` blocks, then these. */
export interface WireTail {
  readonly keep: number
  readonly blocks: ReadonlyArray<WireBlock>
}

/** Every key the native decoders read, for `test/sources.test.ts`. */
export const WIRE_KEYS = {
  run: ['t', 'b', 'i', 'c', 'h'],
  block: ['k', 'runs', 'level', 'ordered', 'start', 'items', 'lang', 'code', 'blocks'],
  kinds: ['p', 'h', 'list', 'code', 'quote', 'rule'],
  message: ['id', 'role', 'status', 'note', 'blocks', 'att', 'fb'],
  tail: ['keep', 'blocks'],
  attachment: ['id', 'kind', 'name', 'size', 'uri', 'w', 'h'],
} as const

const toWireRun = (run: MdRun): WireRun => {
  const out: { t: string; b?: 1; i?: 1; c?: 1; h?: string } = { t: run.text }
  if (run.bold === true) out.b = 1
  if (run.italic === true) out.i = 1
  if (run.code === true) out.c = 1
  if (run.href !== undefined) out.h = run.href
  return out
}

/** Blocks are converted once: settled blocks keep their object, so a streamed reply converts only its tail. */
const converted = new WeakMap<MdBlock, WireBlock>()

export const toWireBlock = (block: MdBlock): WireBlock => {
  const known = converted.get(block)
  if (known !== undefined) return known
  const made = convert(block)
  converted.set(block, made)
  return made
}

const convert = (block: MdBlock): WireBlock => {
  switch (block._tag) {
    case 'Paragraph':
      return { k: 'p', runs: block.runs.map(toWireRun) }
    case 'Heading':
      return { k: 'h', level: block.level, runs: block.runs.map(toWireRun) }
    case 'List':
      return { k: 'list', ordered: block.ordered, start: block.start, items: block.items.map(item => item.map(toWireBlock)) }
    case 'Code':
      return { k: 'code', lang: block.lang, code: block.code }
    case 'Quote':
      return { k: 'quote', blocks: block.blocks.map(toWireBlock) }
    case 'Rule':
      return { k: 'rule' }
  }
}

export const toWireAttachment = (attachment: ChatAttachment): WireAttachment => {
  const out: { -readonly [K in keyof WireAttachment]: WireAttachment[K] } = {
    id: attachment.id,
    kind: attachment.kind,
    name: attachment.name,
    size: attachment.size,
    uri: attachment.uri,
  }
  if ((attachment.width ?? 0) > 0 && (attachment.height ?? 0) > 0) {
    out.w = attachment.width!
    out.h = attachment.height!
  }
  return out
}

export const toWireMessage = (message: ChatMessageInput): WireMessage => {
  const out: { -readonly [K in keyof WireMessage]: WireMessage[K] } = {
    id: message.id,
    role: message.role,
    status: message.status,
    note: message.note ?? '',
    blocks: message.blocks.map(toWireBlock),
  }
  if (message.attachments !== undefined && message.attachments.length > 0) out.att = message.attachments.map(toWireAttachment)
  if (message.feedback !== undefined) out.fb = message.feedback
  return out
}

/** The composer's attachments, as `setComposerAttachments` takes them. */
export const composerAttachmentsJson = (attachments: ReadonlyArray<ChatAttachment>): string =>
  JSON.stringify(attachments.map(toWireAttachment))

/** What `attachmentsPicked` carries in `text`: the wire attachments as JSON. Anything unreadable gives none. */
export const readPickedAttachments = (json: string): Array<ChatAttachment> => {
  try {
    const parsed: unknown = JSON.parse(json)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item: Partial<WireAttachment>) =>
      typeof item?.id === 'string' && (item.kind === 'image' || item.kind === 'file') && typeof item.name === 'string' && typeof item.uri === 'string'
        ? [{ id: item.id, kind: item.kind, name: item.name, size: Number(item.size) || 0, uri: item.uri, width: Number(item.w) || 0, height: Number(item.h) || 0 }]
        : [],
    )
  } catch {
    return []
  }
}

// THE PLAN

export type ChatOp =
  | { readonly op: 'setMessages'; readonly json: string }
  | { readonly op: 'setMessage'; readonly id: string; readonly json: string }
  | { readonly op: 'appendToMessage'; readonly id: string; readonly json: string }

const sameIds = (a: ReadonlyArray<ChatMessageInput>, b: ReadonlyArray<ChatMessageInput>): boolean =>
  a.length === b.length && a.every((message, index) => message.id === b[index]!.id)

const sameAttachments = (a: ReadonlyArray<ChatAttachment> | undefined, b: ReadonlyArray<ChatAttachment> | undefined): boolean =>
  a === b || ((a?.length ?? 0) === 0 && (b?.length ?? 0) === 0)

/** How many leading blocks are the same objects. */
const keptBlocks = (a: ReadonlyArray<MdBlock>, b: ReadonlyArray<MdBlock>): number => {
  let keep = 0
  while (keep < a.length && keep < b.length && a[keep] === b[keep]) keep++
  return keep
}

export const planChat = (
  previous: ReadonlyArray<ChatMessageInput> | undefined,
  next: ReadonlyArray<ChatMessageInput>,
): Array<ChatOp> => {
  if (previous === undefined || !sameIds(previous, next)) {
    return [{ op: 'setMessages', json: JSON.stringify(next.map(toWireMessage)) }]
  }
  const ops: Array<ChatOp> = []
  next.forEach((message, index) => {
    const before = previous[index]!
    if (before === message) return
    const sameFrame =
      before.role === message.role &&
      before.status === message.status &&
      (before.note ?? '') === (message.note ?? '') &&
      before.feedback === message.feedback &&
      sameAttachments(before.attachments, message.attachments)
    if (sameFrame && before.blocks === message.blocks) return
    const keep = sameFrame ? keptBlocks(before.blocks, message.blocks) : 0
    if (sameFrame && keep === before.blocks.length && keep === message.blocks.length) return
    if (keep > 0) {
      const tail: WireTail = { keep, blocks: message.blocks.slice(keep).map(toWireBlock) }
      ops.push({ op: 'appendToMessage', id: message.id, json: JSON.stringify(tail) })
    } else {
      ops.push({ op: 'setMessage', id: message.id, json: JSON.stringify(toWireMessage(message)) })
    }
  })
  return ops
}

// THE NATIVE SIDE, IN TYPESCRIPT

/**
 * What the native view does with the calls, as a list of wire messages.
 * The fake view in tests keeps its messages with this. The Swift and
 * Kotlin views do the same: ignore ids they do not have, and keep at most
 * as many blocks as they hold.
 */
export const applyOps = (shown: ReadonlyArray<WireMessage>, ops: ReadonlyArray<ChatOp>): ReadonlyArray<WireMessage> => {
  let out = shown
  for (const op of ops) {
    switch (op.op) {
      case 'setMessages':
        out = JSON.parse(op.json) as Array<WireMessage>
        break
      case 'setMessage': {
        const made = JSON.parse(op.json) as WireMessage
        out = out.map(message => (message.id === op.id ? made : message))
        break
      }
      case 'appendToMessage': {
        const tail = JSON.parse(op.json) as WireTail
        out = out.map(message =>
          message.id === op.id
            ? { ...message, blocks: [...message.blocks.slice(0, Math.min(tail.keep, message.blocks.length)), ...tail.blocks] }
            : message,
        )
        break
      }
    }
  }
  return out
}
