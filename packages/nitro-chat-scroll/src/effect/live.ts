/**
 * The ChatScroller layer over the native module. Kept apart from the rest
 * so that tests and the fake never load nitro-core.
 *
 * An app without the module gets `ChatScroller.none`: the list scrolls as
 * Nitro UI's list does, and the screen pads itself for the keyboard.
 */
import type { Layer } from 'effect'
import { NitroModules } from 'nitro-core'
import { ChatScroll } from '../ChatScroll.nitro'
import type { ChatScrollApi } from '../types'
import { ChatScroller } from './ChatScroller'

export const ChatScrollerLive: Layer.Layer<ChatScroller> = NitroModules.hasHybridClass('chatscroll.ChatScroll')
  ? ChatScroller.layer(() => new ChatScroll() as unknown as ChatScrollApi)
  : ChatScroller.none
