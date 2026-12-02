import { iOS, type HybridObject } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ContextMenuAction, ListenerSubscription } from '../types'

export * from '#nitro/ContextMenu'

/**
 * Adds a UIContextMenuInteraction to a view: a long press shows the
 * actions, and `onSelect` gets the id of the one picked, on the main
 * thread. `remove()` takes the interaction off the view again.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridContextMenu' } })
export declare class ContextMenu extends HybridObject {
  public constructor()
  attach(view: View, actions: ContextMenuAction[], onSelect: (id: string) => void): ListenerSubscription
}
