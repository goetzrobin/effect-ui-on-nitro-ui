import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildFixture } from '../scripts/fixture.ts'
import { buildIndex, search } from '../src/reference.ts'

const checkedIn = JSON.parse(readFileSync(new URL('../fixtures/search-vectors.json', import.meta.url), 'utf8'))

describe('fixtures/search-vectors.json', () => {
  it('matches what the reference search gives today. If not, the rule changed: run `npm run fixture`', () => {
    expect(checkedIn).toEqual(buildFixture())
  })

  it('every case holds when searched again from the JSON alone', () => {
    const index = buildIndex(checkedIn.notes)
    for (const { query, limit, expected } of checkedIn.cases) {
      expect(search(index, query, limit), query).toEqual(expected)
    }
  })

  it('covers both empty and non-empty answers, and a cut by limit', () => {
    const cases: { expected: { ids: string[]; total: number } }[] = checkedIn.cases
    expect(cases.some((c) => c.expected.total === 0)).toBe(true)
    expect(cases.some((c) => c.expected.total > 10)).toBe(true)
    expect(cases.some((c) => c.expected.ids.length < c.expected.total && c.expected.ids.length > 0)).toBe(true)
  })
})
