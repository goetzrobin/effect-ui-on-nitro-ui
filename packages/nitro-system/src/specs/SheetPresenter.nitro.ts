import { iOS, type HybridObject } from 'nitro-core'
import type { ViewController } from 'nitro-ui-renderer/hybrids'
import type { SheetOptions } from '../types'

export * from '#nitro/SheetPresenter'

/**
 * Presents a Nitro UI ViewController as a UIKit sheet over whatever is on
 * screen. The JavaScript host draws into the controller's view, so the
 * sheet's content is an ordinary part of the app's view tree.
 *
 * `onDismiss` is called only when the person closes the sheet (a swipe
 * down), never after `dismiss`.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridSheetPresenter' } })
export declare class SheetPresenter extends HybridObject {
  public constructor()
  present(controller: ViewController, options: SheetOptions, onDismiss: () => void): void
  /** Changes an open sheet's heights, grabber and corners, animated. */
  update(controller: ViewController, options: SheetOptions): void
  /** Closes the sheet if it is open. Does nothing otherwise. */
  dismiss(controller: ViewController, animated: boolean): void
}
