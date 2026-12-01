import { writeFileSync } from 'node:fs'
import { buildFixture } from './fixture.ts'

const path = new URL('../fixtures/search-vectors.json', import.meta.url)
writeFileSync(path, `${JSON.stringify(buildFixture(), null, 1)}\n`)
console.log(`Wrote ${path.pathname}`)
