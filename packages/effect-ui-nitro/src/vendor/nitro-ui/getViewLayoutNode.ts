// Copied from Nitro UI 0.2.0 (commit 8610446), packages/nitro-ui-renderer/src/getViewLayoutNode.ts.
// MIT licence, copyright (c) 2026 Margelo; see ./LICENSE. Only the view type's import changed.
import type { NLNodeRef } from 'nitro-ui-layout'
import type { NView as View } from '../../nitro/types.ts'

export function getViewLayoutNode(view: View): NLNodeRef {
  return nitroLayout.NLNodeFromHandle(view.layoutNodePtr)
}
