/**
 * Builds the shared test vectors. Swift and Kotlin tests read the JSON this
 * makes (fixtures/search-vectors.json) and must give the same ids and totals.
 */
import { generateNotes } from '../src/generate.ts'
import { buildIndex, search } from '../src/reference.ts'
import type { Note } from '../src/types.ts'

const edgeNotes: Note[] = [
  { id: 'edge-01', title: 'Cat food', body: 'buy more', updatedAt: 10 },
  { id: 'edge-02', title: 'Ideas', body: 'a concatenated list of categories', updatedAt: 0 },
  { id: 'edge-03', title: 'Trip', body: 'remember the cat carrier', updatedAt: 20 },
  { id: 'edge-04', title: 'Zürich', body: 'Straße in München, ΟΔΟΣ and λόγος', updatedAt: 30 },
  { id: 'edge-05', title: 'café', body: 'composed accent', updatedAt: 40 },
  { id: 'edge-06', title: 'cafe\u0301', body: 'decomposed accent', updatedAt: 40 },
  { id: 'edge-07', title: '東京タワー', body: '서울 and İstanbul', updatedAt: 50 },
  { id: 'edge-08', title: "Don't e-mail", body: 'at 9am, 10:30 or 2026-12-01', updatedAt: 60 },
  { id: 'Edge-09', title: 'Same time', body: 'tie on time, upper case id', updatedAt: 70 },
  { id: 'edge-09', title: 'Same time', body: 'tie on time, lower case id', updatedAt: 70 },
  { id: 'edge-10', title: '', body: '', updatedAt: 80 },
  { id: 'edge-11', title: 'ΑΘΗΝΑ', body: 'Ελλάδα', updatedAt: 90 },
]

const queries: { query: string; limit: number }[] = [
  { query: '', limit: 50 },
  { query: '   !! -- ', limit: 50 },
  { query: 'cat', limit: 50 },
  { query: 'CAT carrier', limit: 50 },
  { query: 'catenated', limit: 50 },
  { query: 'zü', limit: 50 },
  { query: 'STRASSE', limit: 50 },
  { query: 'straß', limit: 50 },
  { query: 'οδος', limit: 50 },
  { query: 'λογοσ', limit: 50 },
  { query: 'λόγος', limit: 50 },
  { query: 'λόγοσ', limit: 50 },
  { query: 'οδοσ', limit: 50 },
  { query: 'İSTANBUL', limit: 50 },
  { query: 'café', limit: 50 },
  { query: 'cafe', limit: 50 },
  { query: '東京', limit: 50 },
  { query: '서울', limit: 50 },
  { query: 'i\u0307stanbul', limit: 50 },
  { query: "don't", limit: 50 },
  { query: '9am 2026', limit: 50 },
  { query: 'same time', limit: 50 },
  { query: 'αθ ελλ', limit: 50 },
  { query: 'meeting', limit: 50 },
  { query: 'meeting', limit: 3 },
  { query: 'meeting agenda', limit: 50 },
  { query: 'plan budget review', limit: 50 },
  { query: 'the', limit: 10 },
  { query: 'c', limit: 50 },
  { query: 'coffee mil', limit: 50 },
  { query: 'workout knee', limit: 50 },
  { query: 'brûlée', limit: 50 },
  { query: 'Москва', limit: 50 },
  { query: '29', limit: 50 },
  { query: 'zzzz', limit: 50 },
  { query: 'meeting', limit: 0 },
]

export function buildFixture() {
  const notes = [...edgeNotes, ...generateNotes(400, 42)]
  const index = buildIndex(notes)
  return {
    about:
      'Made by scripts/write-fixture.ts from src/reference.ts. Do not edit by hand. Run `npm run fixture` after changing the rule.',
    notes,
    cases: queries.map(({ query, limit }) => ({ query, limit, expected: search(index, query, limit)! })),
  }
}
