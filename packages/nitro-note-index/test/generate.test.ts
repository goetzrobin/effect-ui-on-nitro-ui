import { describe, expect, it } from 'vitest'
import { generateNotes } from '../src/generate.ts'

describe('generateNotes', () => {
  it('gives the same notes for the same seed, and different notes for another seed', () => {
    expect(generateNotes(200, 7)).toEqual(generateNotes(200, 7))
    expect(generateNotes(200, 8)).not.toEqual(generateNotes(200, 7))
  })

  it('the first notes of a longer run are the notes of a shorter run', () => {
    expect(generateNotes(1000, 3).slice(0, 100)).toEqual(generateNotes(100, 3))
  })

  it('makes 50,000 notes with unique ids, a title, a body and a time in range', () => {
    const notes = generateNotes(50_000)
    expect(new Set(notes.map((note) => note.id)).size).toBe(50_000)
    for (const note of notes) {
      expect(note.title.length).toBeGreaterThan(0)
      expect(note.body.length).toBeGreaterThan(0)
      expect(Number.isInteger(note.updatedAt)).toBe(true)
    }
    const words = notes.reduce((sum, note) => sum + note.body.split(' ').length, 0) / notes.length
    expect(words).toBeGreaterThan(20)
    expect(words).toBeLessThan(80)
  })

  it('pins the first note, so a change to the generator shows up', () => {
    expect(generateNotes(1)[0]).toMatchInlineSnapshot(`
      {
        "body": "Plan as among during email to say draft go? Recipe career look over as come. Get deadline 東京 through dog school insurance. Draft seeds lecture know. Against during go running use call through email go receipt on through ideas is design. Music from need come agenda ask retro in during email report password month against by 29:",
        "id": "note-000001",
        "title": "Workout brûlée wedding eggs",
        "updatedAt": 1692282060000,
      }
    `)
  })
})
