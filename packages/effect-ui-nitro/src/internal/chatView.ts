/**
 * What the host does with a `chatView` element's props and events.
 *
 * `messages` goes through `planChat` from nitro-chat-view's wire: the whole
 * list when a message was added or removed, and only the tail of a message
 * whose leading blocks are the same objects as last time. The composer's
 * text is sent when the prop changes; the view keeps the text if it is
 * what it already shows, so typing is not disturbed. Without nitro-chat-view the host stands in a plain
 * view and the props go nowhere.
 */
import { type ChatAttachment, type ChatMessageInput, composerAttachmentsJson, planChat, readPickedAttachments } from 'nitro-chat-view/wire'

import type { NChatView, NChatViewEvent } from '../nitro/types.ts'

/** Props of a `chatView` element the host hands to the driver. */
export const CHAT_KEYS: ReadonlyArray<string> = [
  'messages',
  'isStreaming',
  'composerText',
  'composerAttachments',
  'placeholder',
  'showsMic',
  'showsAttach',
  'notice',
]

export interface ChatDriver {
  readonly set: (name: string, value: unknown, previous: unknown) => void
  /** Puts the event listener on the view: when made, and when a released node comes back. */
  readonly listen: () => void
  /** Takes the listener off the view when its node is released. */
  readonly release: () => void
}

/** An event's name and payload, as the element's handlers take them. */
export const eventPayload = (event: NChatViewEvent): { readonly name: string; readonly payload: unknown } => {
  switch (event.kind) {
    case 'send':
    case 'changeText':
      return { name: event.kind, payload: { text: event.text } }
    case 'linkPressed':
      return { name: event.kind, payload: { url: event.url } }
    case 'contextAction':
      return { name: event.kind, payload: { id: event.id, action: event.action } }
    case 'scrolledAway':
      return { name: event.kind, payload: { isAtBottom: event.isAtBottom } }
    case 'attachPressed':
      return { name: event.kind, payload: { source: event.action } }
    case 'askAbout':
      return { name: event.kind, payload: { id: event.id, text: event.text } }
    case 'attachmentsPicked':
      return { name: event.kind, payload: { attachments: readPickedAttachments(event.text) } }
    case 'attachmentRemoved':
      return { name: event.kind, payload: { id: event.id } }
    default:
      return { name: event.kind, payload: {} }
  }
}

export const realChat = (view: NChatView, fire: (name: string, payload: unknown) => void): ChatDriver => {
  let shown: ReadonlyArray<ChatMessageInput> | undefined
  const listen = () =>
    view.setOnEvent(event => {
      const { name, payload } = eventPayload(event)
      fire(name, payload)
    })
  listen()
  return {
    listen,
    set: (name, value) => {
      switch (name) {
        case 'messages': {
          const next = (value as ReadonlyArray<ChatMessageInput> | undefined) ?? []
          for (const op of planChat(shown, next)) {
            if (op.op === 'setMessages') view.setMessages(op.json)
            else if (op.op === 'setMessage') view.setMessage(op.id, op.json)
            else view.appendToMessage(op.id, op.json)
          }
          shown = next
          return
        }
        case 'composerText':
          // The host calls this only when the prop changed; the view itself keeps text it already shows.
          view.setComposerText((value as string | undefined) ?? '')
          return
        case 'composerAttachments':
          view.setComposerAttachments(composerAttachmentsJson((value as ReadonlyArray<ChatAttachment> | undefined) ?? []))
          return
        case 'isStreaming':
          view.isStreaming = (value as boolean | undefined) ?? false
          return
        case 'placeholder':
          view.placeholder = (value as string | undefined) ?? 'Message'
          return
        case 'showsMic':
          view.showsMic = (value as boolean | undefined) ?? true
          return
        case 'showsAttach':
          view.showsAttach = (value as boolean | undefined) ?? true
          return
        case 'notice':
          view.notice = (value as string | undefined) ?? ''
          return
      }
    },
    release: () => view.setOnEvent(() => {}),
  }
}

/** The stand-in when the app has no nitro-chat-view: nothing to drive. */
export const plainChat: ChatDriver = { set: () => {}, listen: () => {}, release: () => {} }
