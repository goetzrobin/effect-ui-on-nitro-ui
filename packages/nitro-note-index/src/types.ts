/** One note. `updatedAt` is milliseconds since 1970. */
export interface Note {
  id: string
  title: string
  body: string
  updatedAt: number
}

/** The answer to one query. */
export interface SearchResults {
  /** The query these results are for, as JavaScript sent it. */
  query: string
  /** Up to `limit` note ids, best first. */
  ids: string[]
  /** How many notes matched in all. */
  total: number
  /** How long the search took on the background thread, in milliseconds. */
  tookMs: number
  /** Which `setNotes` call built the index that was searched. 0 before the first one. */
  generation: number
}

/** Set once, when the index is made. */
export interface NoteIndexOptions {
  /** How long the native side waits for typing to stop before it searches. Default 40. */
  debounceMs?: number
  /** The most ids one result holds. Default 50. */
  limit?: number
}

/** Call `remove()` to stop the listener. Calling it again does nothing. */
export interface ListenerSubscription {
  remove: () => void
}

/**
 * What the native module and the JavaScript fake both offer.
 * `dispose()` comes from Nitro's `HybridObject`.
 */
export interface NoteIndexApi {
  setNotes(notes: Note[]): Promise<void>
  setQuery(query: string): void
  addResultsListener(listener: (results: SearchResults) => void): ListenerSubscription
  dispose(): void
}
