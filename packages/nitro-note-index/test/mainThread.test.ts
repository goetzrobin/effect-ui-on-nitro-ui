import { describe, expect, it } from 'vitest'
import { generateNotes } from '../src/generate.ts'
import { MainThreadNoteIndex } from '../src/mainThread.ts'
import { FakeNoteIndex, TestClock } from '../src/testing/index.ts'
import type { SearchResults } from '../src/types.ts'

const make = (limit?: number) => {
  const clock = new TestClock()
  let now = 0
  // Each reading of the time moves it 3 ms, so a search "takes" 3 ms.
  const index = new MainThreadNoteIndex({ clock, now: () => (now += 3), ...(limit === undefined ? {} : { limit }) })
  const got: SearchResults[] = []
  index.addResultsListener((results) => got.push(results))
  return { clock, index, got }
}

describe('MainThreadNoteIndex', () => {
  it('waits 40 ms after the last query, then answers only the latest, with the time it measured', async () => {
    const { clock, index, got } = make()
    await index.setNotes(generateNotes(500))
    index.setQuery('gar')
    clock.advance(30)
    index.setQuery('garden')
    clock.advance(39)
    expect(got).toEqual([])
    clock.advance(1)
    expect(got.map((each) => each.query)).toEqual(['garden'])
    expect(got[0]!.tookMs).toBe(3)
  })

  it('gives the same ids and totals as the fake of the native module, for the same notes and queries', async () => {
    const notes = generateNotes(3000)
    const ours = make(20)
    const clock = new TestClock()
    const fake = new FakeNoteIndex({ clock, limit: 20 })
    const theirs: SearchResults[] = []
    fake.addResultsListener((results) => theirs.push(results))
    await ours.index.setNotes(notes)
    const loaded = fake.setNotes(notes)
    clock.advance(0)
    await loaded
    for (const query of ['recovery', 'plan for', 'next away game', 'tea', 'zzzz', '']) {
      ours.index.setQuery(query)
      ours.clock.advance(40)
      fake.setQuery(query)
      clock.advance(40)
    }
    const strip = (list: SearchResults[]) => list.map(({ query, ids, total }) => ({ query, ids, total }))
    expect(strip(ours.got)).toEqual(strip(theirs))
    expect(ours.got.some((each) => each.total > 20 && each.ids.length === 20)).toBe(true)
  })

  it('new notes search the latest query again; nothing arrives after dispose', async () => {
    const { clock, index, got } = make()
    await index.setNotes([])
    index.setQuery('apple')
    clock.advance(40)
    expect(got.at(-1)!.total).toBe(0)
    await index.setNotes([{ id: 'a', title: 'Apple pie', body: '', updatedAt: 1 }])
    clock.advance(40)
    expect(got.at(-1)).toMatchObject({ query: 'apple', ids: ['a'], total: 1, generation: 2 })
    index.setQuery('pie')
    index.dispose()
    clock.advance(40)
    expect(got).toHaveLength(2)
    expect(() => index.setQuery('x')).toThrow()
  })
})
