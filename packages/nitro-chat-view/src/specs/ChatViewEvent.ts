/**
 * What happened in the chat view. One struct for every event, so the view
 * needs one listener; fields an event does not use are empty.
 *
 * - `send`: Send was pressed; `text` is the composer's text.
 * - `changeText`: the composer's text changed; `text` is the new text.
 * - `micPressed`, `attachPressed`, `stopPressed`: those buttons.
 * - `linkPressed`: a link in a message was tapped; `url` is its address.
 * - `contextAction`: an action from a message's menu; `id` is the message, `action` is `copy` or `reply`.
 * - `scrolledAway`: the newest content went out of view or came back; `isAtBottom` says which.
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

export interface ChatViewEvent {
  kind: ChatViewEventKind
  text: string
  id: string
  action: string
  url: string
  isAtBottom: boolean
}
