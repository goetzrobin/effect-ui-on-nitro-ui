import { Android, iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ChatViewEvent } from './ChatViewEvent'

export * from '#nitro/ChatView'

/**
 * A whole chat screen drawn natively: the transcript (UICollectionView on
 * iOS, RecyclerView on Android), markdown in each message, the thinking
 * row, the composer and its ride on the keyboard. Scrolling and keyboard
 * motion never call JavaScript.
 *
 * Messages travel as JSON in the format of `src/wire.ts`: the native side
 * decodes them once per call. JavaScript calls `appendToMessage` or
 * `setMessage` for each piece of a streamed reply, and only that message's
 * cell is drawn again.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridChatView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridChatView' } })
export declare class ChatView extends View {
  public constructor()
  /** Shown in the empty composer. */
  placeholder: string
  showsMic: boolean
  showsAttach: boolean
  /** A reply is streaming: Send becomes Stop. */
  isStreaming: boolean
  /** A short line over the composer, such as `Listening`. Empty hides it. */
  notice: string
  /** Every message, in order: a JSON array of wire messages. The list keeps cells whose message did not change. */
  setMessages(json: string): void
  /** One message's whole content: a JSON wire message. Unknown ids are ignored. */
  setMessage(id: string, json: string): void
  /** The tail of one message: JSON `{ keep, blocks }`. Keeps the first `keep` blocks and puts `blocks` after them. */
  appendToMessage(id: string, json: string): void
  /** Sets the composer's text when it differs from what is there, keeping the caret at the end. */
  setComposerText(text: string): void
  /** The attachments waiting in the composer, shown as thumbnails and chips with remove buttons: a JSON array of wire attachments. */
  setComposerAttachments(json: string): void
  /** Scrolls to the newest content. */
  scrollToLatest(animated: boolean): void
  /** The one listener for every event. Called on the main thread. */
  setOnEvent(listener: (event: ChatViewEvent) => void): void
}
