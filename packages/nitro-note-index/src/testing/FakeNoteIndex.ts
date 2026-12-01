/**
 * A JavaScript stand-in for the native NoteIndex, for tests and for running
 * without the native module. It keeps the same rules as the Swift and Kotlin
 * code, and is never more forgiving than they are:
 *
 * - setQuery returns at once. Listeners are never called inside it.
 * - Searches wait until no query has come for `debounceMs`.
 * - Only the latest query counts. A newer setQuery, or a setNotes, drops any
 *   search that is waiting or running, even when the text is the same.
 * - setNotes builds a new index. When it is ready, the latest query is
 *   searched again (if there was one). A setNotes that a later one replaced
 *   before it was ready resolves without being used.
 * - Nothing reaches a listener after it is removed or after dispose.
 *   Every call after dispose throws.
 *
 * Time comes from a Clock. Give it a TestClock to move time by hand.
 * The search itself runs at once on the JavaScript thread; `searchMs` and
 * `buildMs` only say how long it pretends to take.
 */
import { buildIndex, DEFAULT_DEBOUNCE_MS, DEFAULT_LIMIT, search, type SearchIndex } from '../reference'
import type { ListenerSubscription, Note, NoteIndexApi, NoteIndexOptions, SearchResults } from '../types'
import { type Clock, realClock } from './clock'

export interface FakeNoteIndexOptions extends NoteIndexOptions {
  clock?: Clock
  /** How long each search pretends to take. Default 0. */
  searchMs?: number
  /** How long building an index pretends to take. Default 0. */
  buildMs?: number
}

interface Request {
  token: number
  query: string
}

interface Load {
  cancel: () => void
  reject: (error: Error) => void
}

export interface FakeNoteIndexStats {
  searchesStarted: number
  /** Searches that started and were dropped because a newer query or notes came. */
  searchesDropped: number
  delivered: number
  /** Errors thrown by listeners. The native module sends these to Nitro's error handler. */
  listenerErrors: unknown[]
}

const disposedError = () => new Error('NoteIndex is disposed.')

export class FakeNoteIndex implements NoteIndexApi {
  readonly stats: FakeNoteIndexStats = { searchesStarted: 0, searchesDropped: 0, delivered: 0, listenerErrors: [] }

  readonly #clock: Clock
  readonly #debounceMs: number
  readonly #limit: number
  readonly #searchMs: number
  readonly #buildMs: number

  #disposed = false
  #token = 0
  #latestQuery: string | undefined
  #index: SearchIndex = { notes: [] }
  #generation = 0
  #lastGeneration = 0
  #listeners = new Map<number, (results: SearchResults) => void>()
  #nextListener = 0
  #cancelDebounce: (() => void) | undefined
  #running: { token: number; cancel: () => void } | undefined
  #loads = new Set<Load>()

  constructor(options: FakeNoteIndexOptions = {}) {
    this.#clock = options.clock ?? realClock
    this.#debounceMs = Math.max(0, options.debounceMs ?? DEFAULT_DEBOUNCE_MS)
    this.#limit = Math.max(0, Math.floor(options.limit ?? DEFAULT_LIMIT))
    this.#searchMs = options.searchMs ?? 0
    this.#buildMs = options.buildMs ?? 0
  }

  get listenerCount(): number {
    return this.#listeners.size
  }

  get disposed(): boolean {
    return this.#disposed
  }

  setNotes(notes: Note[]): Promise<void> {
    if (this.#disposed) return Promise.reject(disposedError())
    // Copy now, like the native call does, so later changes to the array do not count.
    const copy = notes.map((note) => ({ ...note }))
    const generation = ++this.#lastGeneration
    this.#bumpToken()
    return new Promise<void>((resolve, reject) => {
      const load: Load = { cancel: () => {}, reject }
      load.cancel = this.#clock.schedule(this.#buildMs, () => {
        this.#loads.delete(load)
        const built = buildIndex(copy)
        if (generation === this.#lastGeneration) {
          this.#index = built
          this.#generation = generation
          if (this.#latestQuery !== undefined) this.#request(this.#latestQuery)
        }
        resolve()
      })
      this.#loads.add(load)
    })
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
    this.#bumpToken()
    this.#cancelDebounce?.()
    this.#cancelDebounce = undefined
    this.#listeners.clear()
    for (const load of this.#loads) {
      load.cancel()
      load.reject(disposedError())
    }
    this.#loads.clear()
  }

  /** A new token makes every older request stale, and drops the search in flight. */
  #bumpToken(): number {
    this.#token++
    if (this.#running !== undefined) {
      this.#running.cancel()
      this.#running = undefined
      this.stats.searchesDropped++
    }
    return this.#token
  }

  #request(query: string): void {
    const request: Request = { token: this.#bumpToken(), query }
    this.#cancelDebounce?.()
    this.#cancelDebounce = this.#clock.schedule(this.#debounceMs, () => {
      this.#cancelDebounce = undefined
      this.#start(request)
    })
  }

  #start(request: Request): void {
    this.stats.searchesStarted++
    if (request.token !== this.#token) {
      // The native search sees this at its first check and stops.
      this.stats.searchesDropped++
      return
    }
    const index = this.#index
    const generation = this.#generation
    const cancel = this.#clock.schedule(this.#searchMs, () => {
      this.#running = undefined
      const outcome = search(index, request.query, this.#limit)!
      this.#deliver(request, { query: request.query, ...outcome, tookMs: this.#searchMs, generation })
    })
    this.#running = { token: request.token, cancel }
  }

  #deliver(request: Request, results: SearchResults): void {
    if (this.#disposed || request.token !== this.#token) {
      this.stats.searchesDropped++
      return
    }
    this.stats.delivered++
    for (const [id, listener] of [...this.#listeners]) {
      if (!this.#listeners.has(id)) continue
      try {
        // Each listener gets its own copy, as each native call converts the result again.
        listener({ ...results, ids: [...results.ids] })
      } catch (error) {
        this.stats.listenerErrors.push(error)
      }
    }
  }
}
