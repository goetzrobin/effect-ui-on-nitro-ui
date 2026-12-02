import { Android, iOS, type HybridObject } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ChatScrollOptions, ChatScrollState } from './types'

export * from '#nitro/ChatScroll'

/**
 * The scrolling of a chat app for a Nitro UI list: room for the reply under
 * a sent message, a composer that rides the keyboard, interactive keyboard
 * dismissal, and scroll reports.
 *
 * It takes Nitro UI's own `View`s as parameters and reaches the UIView
 * behind each (and the UIScrollView inside the list), as nitro-fluid does.
 * The keyboard is followed on the native side, so JavaScript does nothing
 * per frame. See `types.ts` (`ChatScrollApi`) for what each call does.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridChatScroll' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridChatScroll' } })
export declare class ChatScroll extends HybridObject {
  public constructor()
  readonly handlesKeyboard: boolean
  readonly state: ChatScrollState
  attach(list: View, dock: View, options: ChatScrollOptions, onChange: (state: ChatScrollState) => void): void
  lift(view: View): void
  detach(): void
  pin(itemId: string, index: number): void
  scrollToBottom(animated: boolean): void
}
