/**
 * The search rule, in TypeScript. Swift (ios/NoteSearchEngine.swift) and
 * Kotlin (android/.../NoteSearchEngine.kt) follow it line for line, and
 * fixtures/search-vectors.json checks that all three agree.
 *
 * 1. Lowercase the text, then turn every final sigma (ς) into σ.
 * 2. A word is a run of letters, marks and digits (Unicode L, M and N).
 *    Everything else separates words.
 * 3. An empty query (no words) matches nothing.
 * 4. A note matches when every query word is the start of some word in its
 *    title or body.
 * 5. Title matches come first: a note where at least one query word is the
 *    start of a title word. Then notes that match in the body only.
 * 6. Within each group, newer `updatedAt` first, then `id` by UTF-16 code
 *    units, then the order the notes were given in.
 * 7. Return the first `limit` ids and the number of matches.
 *
 * There is no Unicode normalization: "é" as one code point and "e" plus a
 * combining accent are different letters.
 */
import type { Note } from './types'

export const DEFAULT_DEBOUNCE_MS = 40
export const DEFAULT_LIMIT = 50
/** The search looks for a stop request once every this many notes. */
export const CHECK_EVERY = 256

const WORD = /[\p{L}\p{M}\p{N}]+/gu

export function normalize(text: string): string {
  return text.toLowerCase().replaceAll('\u03c2', '\u03c3')
}

export function words(text: string): string[] {
  return normalize(text).match(WORD) ?? []
}

/** Unique words sorted by UTF-16 code units, which is what `<` compares in JavaScript. */
function sortedWords(text: string): string[] {
  return [...new Set(words(text))].sort(compareCodeUnits)
}

export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export interface IndexedNote {
  readonly id: string
  readonly updatedAt: number
  readonly titleWords: readonly string[]
  readonly bodyWords: readonly string[]
}

export interface SearchIndex {
  readonly notes: readonly IndexedNote[]
}

export function buildIndex(notes: readonly Note[]): SearchIndex {
  return {
    notes: notes.map((note) => ({
      id: note.id,
      updatedAt: note.updatedAt,
      titleWords: sortedWords(note.title),
      bodyWords: sortedWords(note.body),
    })),
  }
}

/** True when some word in `sorted` starts with `prefix`. Binary search for the first word not below it. */
export function hasWordStartingWith(sorted: readonly string[], prefix: string): boolean {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (sorted[middle]! < prefix) low = middle + 1
    else high = middle
  }
  return low < sorted.length && sorted[low]!.startsWith(prefix)
}

export interface SearchOutcome {
  ids: string[]
  total: number
}

/**
 * Runs the rule. `shouldStop` is asked before note 0, 256, 512 and so on.
 * When it says yes, the search stops and returns `undefined`.
 */
export function search(
  index: SearchIndex,
  query: string,
  limit: number,
  shouldStop?: () => boolean,
): SearchOutcome | undefined {
  const queryWords = words(query)
  if (queryWords.length === 0) return { ids: [], total: 0 }
  const matches: { position: number; titleMatch: boolean }[] = []
  const notes = index.notes
  for (let position = 0; position < notes.length; position++) {
    if (position % CHECK_EVERY === 0 && shouldStop?.() === true) return undefined
    const note = notes[position]!
    let titleMatch = false
    let all = true
    for (const queryWord of queryWords) {
      if (hasWordStartingWith(note.titleWords, queryWord)) titleMatch = true
      else if (!hasWordStartingWith(note.bodyWords, queryWord)) {
        all = false
        break
      }
    }
    if (all) matches.push({ position, titleMatch })
  }
  matches.sort((a, b) => {
    if (a.titleMatch !== b.titleMatch) return a.titleMatch ? -1 : 1
    const left = notes[a.position]!
    const right = notes[b.position]!
    if (left.updatedAt !== right.updatedAt) return right.updatedAt - left.updatedAt
    return compareCodeUnits(left.id, right.id) || a.position - b.position
  })
  const count = Math.min(Math.max(0, Math.floor(limit) || 0), matches.length)
  const ids: string[] = []
  for (let i = 0; i < count; i++) ids.push(notes[matches[i]!.position]!.id)
  return { ids, total: matches.length }
}
