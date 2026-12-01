import { describe, expect, it } from 'vitest'
import { buildIndex, search, words } from '../src/reference.ts'
import type { Note } from '../src/types.ts'

const note = (id: string, title: string, body: string, updatedAt = 0): Note => ({ id, title, body, updatedAt })

const run = (notes: Note[], query: string, limit = 50) => search(buildIndex(notes), query, limit)!

describe('words', () => {
  it('lowercases and splits on anything that is not a letter, mark or digit', () => {
    expect(words("Don't e-mail ME at 9am!")).toEqual(['don', 't', 'e', 'mail', 'me', 'at', '9am'])
  })

  it('keeps letters from any script, and keeps a decomposed accent with its letter', () => {
    expect(words('Café Zürich ΟΔΟΣ 東京 cafe\u0301')).toEqual(['café', 'zürich', 'οδοσ', '東京', 'cafe\u0301'])
  })

  it('folds the Greek final sigma to the plain sigma, so both spellings match', () => {
    expect(words('λόγος')).toEqual(words('ΛΌΓΟΣ'))
  })
})

describe('search', () => {
  const notes = [
    note('a', 'Groceries', 'milk, eggs and bread'),
    note('b', 'Ideas', 'a concatenated list of categories'),
    note('c', 'Cat food', 'buy more', 10),
    note('d', 'Trip', 'remember the cat carrier', 20),
  ]

  it('an empty query, or one with no letters or digits, returns nothing', () => {
    expect(run(notes, '')).toEqual({ ids: [], total: 0 })
    expect(run(notes, '  -- !! ')).toEqual({ ids: [], total: 0 })
  })

  it('a query word matches the start of a word, never the middle', () => {
    expect(run(notes, 'cat')).toEqual({ ids: ['c', 'd', 'b'], total: 3 })
    expect(run(notes, 'catenated')).toEqual({ ids: [], total: 0 })
    expect(run(notes, 'egories')).toEqual({ ids: [], total: 0 })
  })

  it('every query word must match, in the title or the body, in any order', () => {
    expect(run(notes, 'bread MILK')).toEqual({ ids: ['a'], total: 1 })
    expect(run(notes, 'cat carrier')).toEqual({ ids: ['d'], total: 1 })
    expect(run(notes, 'cat milk')).toEqual({ ids: [], total: 0 })
  })

  it('ranks a title match above a body-only match, even when the body match is newer', () => {
    const ranked = [note('old-title', 'Cats', '', 1), note('new-body', 'Pets', 'cats', 99)]
    expect(run(ranked, 'cat').ids).toEqual(['old-title', 'new-body'])
  })

  it('a note with one query word in the title counts as a title match', () => {
    const ranked = [note('body', 'x', 'red apple', 50), note('title', 'Apple', 'red', 1)]
    expect(run(ranked, 'red apple').ids).toEqual(['title', 'body'])
  })

  it('within a rank, newer first, then by id', () => {
    const ranked = [note('b', 'Plan', '', 5), note('a', 'Plan', '', 5), note('c', 'Plan', '', 9)]
    expect(run(ranked, 'plan').ids).toEqual(['c', 'a', 'b'])
  })

  it('compares ids by UTF-16 code units, so uppercase sorts before lowercase', () => {
    const ranked = [note('b', 'Plan', ''), note('B', 'Plan', ''), note('a', 'Plan', '')]
    expect(run(ranked, 'plan').ids).toEqual(['B', 'a', 'b'])
  })

  it('returns at most `limit` ids and still counts every match', () => {
    const many = Array.from({ length: 120 }, (_, i) => note(`n${String(i).padStart(3, '0')}`, 'Same', '', i))
    const result = run(many, 'same', 50)
    expect(result.total).toBe(120)
    expect(result.ids).toHaveLength(50)
    expect(result.ids[0]).toBe('n119')
    expect(run(many, 'same', 0)).toEqual({ ids: [], total: 120 })
  })

  it('matches letters outside ASCII, in either case', () => {
    const intl = [note('z', 'Zürich', ''), note('s', 'Straße', ''), note('g', 'ΟΔΟΣ', ''), note('k', '東京タワー', '')]
    expect(run(intl, 'zü').ids).toEqual(['z'])
    expect(run(intl, 'STRA').ids).toEqual(['s'])
    expect(run(intl, 'οδος').ids).toEqual(['g'])
    expect(run(intl, '東京').ids).toEqual(['k'])
  })

  it('does not treat a composed and a decomposed accent as the same letter', () => {
    // Plain code point comparison, the same in Swift, Kotlin and JavaScript. No Unicode normalization.
    const accents = [note('composed', 'café', ''), note('decomposed', 'cafe\u0301', '')]
    expect(run(accents, 'café').ids).toEqual(['composed'])
    expect(run(accents, 'cafe\u0301').ids).toEqual(['decomposed'])
    expect(run(accents, 'cafe').ids).toEqual(['decomposed'])
  })

  it('a later index does not see notes from an earlier one', () => {
    const first = buildIndex([note('a', 'Alpha', '')])
    const second = buildIndex([note('b', 'Beta', '')])
    expect(search(first, "alpha", 50)!.total).toBe(1)
    expect(search(second, "alpha", 50)!.total).toBe(0)
  })

  it('stops early and returns undefined when asked to stop', () => {
    const many = Array.from({ length: 2000 }, (_, i) => note(`n${i}`, 'Same', ''))
    let checks = 0
    const result = search(buildIndex(many), 'same', 50, () => ++checks > 2)
    expect(result).toBeUndefined()
    expect(checks).toBe(3)
  })
})
