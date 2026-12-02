/**
 * What happened in the chat view. One struct for every event, so the view
 * needs one listener; fields an event does not use are empty.
 *
 * - `send`: Send was pressed; `text` is the composer's text.
 * - `changeText`: the composer's text changed; `text` is the new text.
 * - `micPressed`, `stopPressed`: those buttons.
 * - `attachPressed`: Files in the attach menu; `action` is `files`. The
 *   screen opens the document picker. (Photos and the camera are picked
 *   natively and come as `attachmentsPicked`.)
 * - `linkPressed`: a link in a message was tapped; `url` is its address.
 * - `contextAction`: a message action; `id` is the message and `action` one
 *   of `copy`, `retry`, `good`, `bad`, `share` (a reply's action row), `edit`
 *   (a user message's menu) or `reply`. Copy and Share are done natively.
 * - `scrolledAway`: the latest content went out of view or came back; `isAtBottom` says which.
 * - `askAbout`: "Ask Sam about this" on selected text; `text` is the selection, `id` its message.
 * - `attachmentsPicked`: photos or a camera picture were picked; `text` is
 *   a JSON array of wire attachments (`src/wire.ts`).
 * - `attachmentRemoved`: the remove button on a composer attachment; `id` is the attachment.
 */
export type ChatViewEventKind =
  | 'send'
  | 'changeText'
  | 'micPressed'
  | 'attachPressed'
  | 'stopPressed'
  | 'linkPressed'
  | 'contextAction'
  | 'scrolledAway'
  | 'askAbout'
  | 'attachmentsPicked'
  | 'attachmentRemoved'

export interface ChatViewEvent {
  kind: ChatViewEventKind
  text: string
  id: string
  action: string
  url: string
  isAtBottom: boolean
}
