/**
 * A rough timing table for the TypeScript reference search over 50,000
 * generated notes, in Node. This is JavaScript on a desktop CPU with a JIT.
 * It is not the Swift or Kotlin code, and not a phone. Hermes on a phone has
 * no JIT and is slower. Read it only as a guide to how much work leaves the
 * main thread.
 */
import { performance } from 'node:perf_hooks'
import { generateNotes } from '../src/generate.ts'
import { buildIndex, search } from '../src/reference.ts'

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
const time = (run: () => unknown, rounds: number) =>
  median(
    Array.from({ length: rounds }, () => {
      const start = performance.now()
      run()
      return performance.now() - start
    }),
  )

const notes = generateNotes(50_000)
const build = time(() => buildIndex(notes), 5)
const index = buildIndex(notes)

const queries: Record<string, string[]> = {
  '1 word': ['m', 'meet', 'coffee', 'zürich'],
  '2 words': ['meeting agenda', 'coffee mil', 'tr pla'],
  '3 words': ['plan budget review', 'the run knee', 'c d e'],
}

console.log(`Node ${process.version}, ${notes.length} notes\n`)
console.log('| Step | Median ms | Matches |')
console.log('|---|---|---|')
console.log(`| Build the index | ${build.toFixed(1)} | |`)
for (const [label, list] of Object.entries(queries)) {
  for (const query of list) {
    for (let i = 0; i < 3; i++) search(index, query, 50) // warm up
    const ms = time(() => search(index, query, 50), 15)
    console.log(`| Search, ${label}: "${query}" | ${ms.toFixed(1)} | ${search(index, query, 50)!.total} |`)
  }
}
