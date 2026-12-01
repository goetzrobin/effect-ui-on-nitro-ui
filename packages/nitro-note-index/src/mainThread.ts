/**
 * The note index in plain JavaScript, searching on the thread that calls it.
 *
 * It keeps the native module's rules for what callers see: setQuery returns
 * at once, a search waits until no query has come for `debounceMs`, only the
 * latest query counts, and setNotes searches the latest query again. The
 * difference is where the work runs. Building the index and each search run
 * here, on the JavaScript thread, which on the phone is the main thread. A
 * search of 200,000 notes holds that thread for as long as it takes.
 *
 * It is a real implementation, not a test fake: `tookMs` is measured with
 * `now`. It exists to compare against the native module.
 */
import { buildIndex, DEFAULT_DEBOUNCE_MS, DEFAULT_LIMIT, search, type SearchIndex } from './reference'
import { type Clock, realClock } from './testing/clock'
import type { ListenerSubscription, Note, NoteIndexApi, NoteIndexOptions, SearchResults } from './types'

export interface MainThreadNoteIndexOptions extends NoteIndexOptions {
  /** When a search runs. Default: setTimeout. */
  clock?: Clock
  /** Milliseconds, for `tookMs`. Default: `performance.now()`. */
  now?: () => number
}

const disposedError = () => new Error('NoteIndex is disposed.')

export class MainThreadNoteIndex implements NoteIndexApi {
  readonly #clock: Clock
  readonly #now: () => number
  readonly #debounceMs: number
  readonly #limit: number

  #disposed = false
  #index: SearchIndex = { notes: [] }
  #generation = 0
  #latestQuery: string | undefined
  #cancelDebounce: (() => void) | undefined
  #listeners = new Map<number, (results: SearchResults) => void>()
  #nextListener = 0

  constructor(options: MainThreadNoteIndexOptions = {}) {
    this.#clock = options.clock ?? realClock
    this.#now = options.now ?? (() => performance.now())
    this.#debounceMs = Math.max(0, options.debounceMs ?? DEFAULT_DEBOUNCE_MS)
    this.#limit = Math.max(0, Math.floor(options.limit ?? DEFAULT_LIMIT))
  }

  /** Builds the index now, before it returns. */
  setNotes(notes: Note[]): Promise<void> {
    if (this.#disposed) return Promise.reject(disposedError())
    this.#index = buildIndex(notes)
    this.#generation++
    if (this.#latestQuery !== undefined) this.#request(this.#latestQuery)
    return Promise.resolve()
  }

  setQuery(query: string): void {
    if (this.#disposed) throw disposedError()
    this.#latestQuery = query
    this.#request(query)
  }

  addResultsListener(listener: (results: SearchResults) => void): ListenerSubscription {
    if (this.#disposed) throw disposedError()
    const id = this.#nextListener++
    this.#listeners.set(id, listener)
    return { remove: () => void this.#listeners.delete(id) }
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#cancelDebounce?.()
    this.#cancelDebounce = undefined
    this.#listeners.clear()
  }

  #request(query: string): void {
    this.#cancelDebounce?.()
    this.#cancelDebounce = this.#clock.schedule(this.#debounceMs, () => {
      this.#cancelDebounce = undefined
      const start = this.#now()
      const outcome = search(this.#index, query, this.#limit)!
      const results: SearchResults = { query, ...outcome, tookMs: this.#now() - start, generation: this.#generation }
      for (const [id, listener] of [...this.#listeners]) {
        if (!this.#listeners.has(id)) continue
        try {
          listener({ ...results, ids: [...results.ids] })
        } catch (error) {
          // As the native module does with a listener's error: report it, keep going.
          console.error(error)
        }
      }
    })
  }
}
