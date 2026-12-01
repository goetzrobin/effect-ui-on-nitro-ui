import { describe, expect, it } from 'vitest'
import { FakeNoteIndex, TestClock } from '../src/testing/index.ts'
import type { Note, SearchResults } from '../src/types.ts'

const notes: Note[] = [
  { id: 'a', title: 'Apple pie', body: 'flour and butter', updatedAt: 3 },
  { id: 'b', title: 'Apricot jam', body: 'sugar', updatedAt: 2 },
  { id: 'c', title: 'Banana bread', body: 'apple sauce', updatedAt: 1 },
]

/** Lets resolved promises run their callbacks. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

async function setup(options: ConstructorParameters<typeof FakeNoteIndex>[0] = {}) {
  const clock = new TestClock()
  const index = new FakeNoteIndex({ clock, searchMs: 10, buildMs: 5, ...options })
  const received: SearchResults[] = []
  const subscription = index.addResultsListener((results) => received.push(results))
  const loaded = index.setNotes(notes)
  clock.advance(5)
  await loaded
  // Loading searches the latest query again. Before any query, that is the empty query.
  clock.advance(100)
  received.length = 0
  return { clock, index, received, subscription }
}

describe('FakeNoteIndex', () => {
  it('waits for typing to stop, then delivers one result', async () => {
    const { clock, index, received } = await setup()
    index.setQuery('ap')
    clock.advance(39)
    expect(received).toEqual([])
    clock.advance(1) // debounce over, the search starts
    clock.advance(9)
    expect(received).toEqual([])
    clock.advance(1) // the search is done
    expect(received).toEqual([{ query: 'ap', ids: ['a', 'b', 'c'], total: 3, tookMs: 10, generation: 1 }])
  })

  it('never calls a listener inside setQuery', async () => {
    const { index, received } = await setup({ debounceMs: 0, searchMs: 0 })
    index.setQuery('apple')
    expect(received).toEqual([])
  })

  it('rapid queries deliver only the latest', async () => {
    const { clock, index, received } = await setup()
    for (const query of ['a', 'ap', 'app', 'appl', 'apple']) {
      index.setQuery(query)
      clock.advance(20)
    }
    clock.advance(1000)
    expect(received.map((r) => r.query)).toEqual(['apple'])
    expect(received[0]!.ids).toEqual(['a', 'c'])
  })

  it('a search for an older query is never delivered once a newer query is set', async () => {
    const { clock, index, received } = await setup()
    index.setQuery('apple')
    clock.advance(45) // the "apple" search is running and ends at 50
    index.setQuery('banana') // still inside the debounce when "apple" would finish
    clock.advance(10)
    expect(received).toEqual([])
    clock.advance(1000)
    expect(received.map((r) => r.query)).toEqual(['banana'])
    expect(index.stats.searchesDropped).toBe(1)
  })

  it('the same text typed again still drops the older search', async () => {
    const { clock, index, received } = await setup()
    index.setQuery('apple')
    clock.advance(45)
    index.setQuery('apple')
    clock.advance(1000)
    expect(received).toHaveLength(1)
    expect(index.stats.searchesDropped).toBe(1)
  })

  it('setNotes during a search drops the stale search and searches the new notes', async () => {
    const { clock, index, received } = await setup()
    index.setQuery('apple')
    clock.advance(45)
    const reloaded = index.setNotes([{ id: 'z', title: 'Apple tart', body: '', updatedAt: 9 }])
    clock.advance(5)
    await reloaded
    clock.advance(1000)
    expect(received).toEqual([{ query: 'apple', ids: ['z'], total: 1, tookMs: 10, generation: 2 }])
    expect(index.stats.searchesDropped).toBe(1)
  })

  it('a second setNotes before the first is built wins, and both promises resolve', async () => {
    const { clock, index, received } = await setup()
    index.setQuery('kiwi')
    const first = index.setNotes([{ id: 'old', title: 'Kiwi', body: '', updatedAt: 1 }])
    const second = index.setNotes([{ id: 'new', title: 'Kiwi', body: '', updatedAt: 1 }])
    clock.advance(5)
    await Promise.all([first, second])
    clock.advance(1000)
    expect(received.map((r) => [r.ids, r.generation])).toEqual([[['new'], 3]])
  })

  it('an empty query delivers an empty result', async () => {
    const { clock, index, received } = await setup()
    index.setQuery('apple')
    clock.advance(1000)
    index.setQuery('   ')
    clock.advance(1000)
    expect(received.at(-1)).toEqual({ query: '   ', ids: [], total: 0, tookMs: 10, generation: 1 })
  })

  it('uses the limit option', async () => {
    const { clock, index, received } = await setup({ limit: 1 })
    index.setQuery('ap')
    clock.advance(1000)
    expect(received[0]).toMatchObject({ ids: ['a'], total: 3 })
  })

  it('no callbacks after a listener is removed, even for a search already running', async () => {
    const { clock, index, received, subscription } = await setup()
    index.setQuery('apple')
    clock.advance(45)
    subscription.remove()
    subscription.remove() // a second remove does nothing
    expect(index.listenerCount).toBe(0)
    clock.advance(1000)
    expect(received).toEqual([])
  })

  it('a listener removed by another listener during delivery is not called', async () => {
    const { clock, index } = await setup()
    const calls: string[] = []
    let second: { remove: () => void } | undefined
    index.addResultsListener(() => {
      calls.push('first')
      second?.remove()
    })
    second = index.addResultsListener(() => calls.push('second'))
    index.setQuery('apple')
    clock.advance(1000)
    expect(calls).toEqual(['first'])
  })

  it('a listener that throws does not stop the others', async () => {
    const { clock, index, received } = await setup()
    index.addResultsListener(() => {
      throw new Error('boom')
    })
    index.setQuery('apple')
    clock.advance(1000)
    expect(received).toHaveLength(1)
    expect(index.stats.listenerErrors).toHaveLength(1)
  })

  it('no callbacks after dispose, and every call after it throws', async () => {
    const { clock, index, received } = await setup()
    index.setQuery('apple')
    clock.advance(45)
    index.dispose()
    index.dispose() // a second dispose does nothing
    clock.advance(1000)
    expect(received).toEqual([])
    expect(index.listenerCount).toBe(0)
    expect(clock.pending).toBe(0)
    expect(() => index.setQuery('x')).toThrow(/disposed/)
    expect(() => index.addResultsListener(() => {})).toThrow(/disposed/)
    await expect(index.setNotes([])).rejects.toThrow(/disposed/)
  })

  it('dispose while notes are loading rejects that load', async () => {
    const clock = new TestClock()
    const index = new FakeNoteIndex({ clock, buildMs: 5 })
    const loading = index.setNotes(notes)
    index.dispose()
    await expect(loading).rejects.toThrow(/disposed/)
  })

  it('before any notes, a query gives an empty result from generation 0', async () => {
    const clock = new TestClock()
    const index = new FakeNoteIndex({ clock })
    const received: SearchResults[] = []
    index.addResultsListener((r) => received.push(r))
    index.setQuery('apple')
    clock.advance(1000)
    await flush()
    expect(received).toEqual([{ query: 'apple', ids: [], total: 0, tookMs: 0, generation: 0 }])
  })
})

describe('TestClock', () => {
  it('runs tasks in time order, including tasks added while it runs', () => {
    const clock = new TestClock()
    const order: string[] = []
    clock.schedule(10, () => order.push('b'))
    clock.schedule(5, () => {
      order.push('a')
      clock.schedule(1, () => order.push('a2'))
    })
    clock.schedule(10, () => order.push('c'))
    clock.advance(9)
    expect(order).toEqual(['a', 'a2'])
    expect(clock.now).toBe(9)
    clock.advance(1)
    expect(order).toEqual(['a', 'a2', 'b', 'c'])
  })

  it('a cancelled task does not run', () => {
    const clock = new TestClock()
    let ran = false
    const cancel = clock.schedule(1, () => (ran = true))
    cancel()
    clock.advance(5)
    expect(ran).toBe(false)
    expect(clock.pending).toBe(0)
  })
})
