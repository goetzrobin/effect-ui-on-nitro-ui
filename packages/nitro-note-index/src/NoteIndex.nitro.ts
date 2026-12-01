import { Android, iOS, type HybridObject } from 'nitro-core'
import type { ListenerSubscription, Note, NoteIndexOptions, SearchResults } from './types'

export * from '#nitro/NoteIndex'

/**
 * A note search that runs off the main thread.
 *
 * JavaScript sends the latest query. Native code waits until typing stops,
 * drops stale searches, searches on a background thread, and calls the
 * listeners on the main thread, which is the JavaScript thread in Nitro UI.
 *
 * `dispose()` comes from HybridObject. It stops all work and releases the
 * listeners. Every call after it throws.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridNoteIndex' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridNoteIndex' } })
export declare class NoteIndex extends HybridObject {
  /** `debounceMs` (default 40) and `limit` (default 50) are fixed for the life of the index. */
  public constructor(options?: NoteIndexOptions)

  /**
   * Copies the notes across once, then builds a new index on a background thread.
   * Resolves when that index is in use, or when a later call replaced it first.
   * Any search in flight against the old index is dropped, and the latest query is searched again.
   */
  setNotes(notes: Note[]): Promise<void>

  /** Returns at once. Only the latest query counts. Results come through the listeners. */
  setQuery(query: string): void

  /** Calls `listener` on the main thread with each new result, until `remove()` or `dispose()`. */
  addResultsListener(listener: (results: SearchResults) => void): ListenerSubscription
}
