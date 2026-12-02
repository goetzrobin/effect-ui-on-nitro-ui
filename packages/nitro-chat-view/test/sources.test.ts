/**
 * The Swift and Kotlin sides cannot be compiled here. This checks that
 * they stay in step with the TypeScript wire and spec: every wire key and
 * block kind is read by both decoders, and every event kind is sent by
 * both views.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { WIRE_KEYS } from '../src/wire.ts'

const root = join(import.meta.dirname, '..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const kotlinDir = 'android/src/main/java/com/margelo/nitro/chat'

const swiftWire = read('ios/ChatWire.swift')
const kotlinWire = read(`${kotlinDir}/ChatWire.kt`)
const swiftViews = ['ios/ChatSurface.swift', 'ios/ChatMessageCell.swift', 'ios/ChatComposer.swift'].map(read).join('\n')
const kotlinViews = read(`${kotlinDir}/ChatSurface.kt`)
const spec = read('src/specs/ChatViewEvent.ts')

const eventKinds = [...spec.match(/export type ChatViewEventKind =([^]*?)\n\n/)![1]!.matchAll(/'(\w+)'/g)].map(match => match[1]!)

/** A key Swift reads: a stored property (`let t:`) or a coding key (`case k, runs`). */
const swiftReads = (key: string) => new RegExp(`(let ${key}\\s*:)|(case [\\w, ]*\\b${key}\\b)`).test(swiftWire)
/** A key Kotlin reads: a JSON getter call such as `run.optString("t"` (not a `"h" ->` kind). */
const kotlinReads = (key: string) => new RegExp(`\\.\\w+\\("${key}"`).test(kotlinWire)

describe('the wire, in Swift and Kotlin', () => {
  const keys = [...new Set([...WIRE_KEYS.run, ...WIRE_KEYS.block, ...WIRE_KEYS.message, ...WIRE_KEYS.tail])]

  it.each(keys)('both decoders read %s', key => {
    expect(swiftReads(key)).toBe(true)
    expect(kotlinReads(key)).toBe(true)
  })

  it.each([...WIRE_KEYS.kinds])('both decoders know the block kind %s', kind => {
    expect(swiftWire).toContain(`case "${kind}":`)
    expect(kotlinWire).toContain(`"${kind}" ->`)
  })
})

describe('events, in Swift and Kotlin', () => {
  it('the spec names eight kinds', () => {
    expect(eventKinds).toEqual(['send', 'changeText', 'micPressed', 'attachPressed', 'stopPressed', 'linkPressed', 'contextAction', 'scrolledAway'])
  })

  it.each(eventKinds)('both views send %s', kind => {
    // Nitrogen writes union cases in lower case in Swift and upper case in Kotlin.
    expect(swiftViews).toMatch(new RegExp(`emit\\(\\.${kind.toLowerCase()}\\b`))
    expect(kotlinViews).toContain(`ChatViewEventKind.${kind.toUpperCase()}`)
  })

  it('both menus offer copy and reply', () => {
    for (const action of ['copy', 'reply']) {
      expect(swiftViews).toContain(`"${action}"`)
      expect(kotlinViews).toContain(`action = "${action}"`)
    }
  })
})
