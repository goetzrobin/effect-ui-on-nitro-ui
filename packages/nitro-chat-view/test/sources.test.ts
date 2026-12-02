/**
 * The Swift and Kotlin sides cannot be compiled here. This checks that
 * they stay in step with the TypeScript wire and spec: every wire key and
 * block kind is read by both decoders, and every event kind is sent by
 * both views.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import * as Scroll from '../src/scroll.ts'
import { WIRE_KEYS } from '../src/wire.ts'

const root = join(import.meta.dirname, '..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const kotlinDir = 'android/src/main/java/com/margelo/nitro/chat'

const swiftWire = read('ios/ChatWire.swift')
const kotlinWire = read(`${kotlinDir}/ChatWire.kt`)
const swiftViews = ['ios/ChatSurface.swift', 'ios/ChatMessageCell.swift', 'ios/ChatComposer.swift', 'ios/ChatAttachments.swift'].map(read).join('\n')
const kotlinViews = read(`${kotlinDir}/ChatSurface.kt`)
const swiftScroll = read('ios/ChatScrollMath.swift')
const spec = read('src/specs/ChatViewEvent.ts')

const eventKinds = [...spec.match(/export type ChatViewEventKind =([^]*?)\n\n/)![1]!.matchAll(/'(\w+)'/g)].map(match => match[1]!)

/** A key Swift reads: a stored property (`let t:`) or a coding key (`case k, runs`). */
const swiftReads = (key: string) => new RegExp(`(let ${key}\\s*:)|(case [\\w, ]*\\b${key}\\b)`).test(swiftWire)
/** A key Kotlin reads: a JSON getter call such as `run.optString("t"` (not a `"h" ->` kind). */
const kotlinReads = (key: string) => new RegExp(`\\.\\w+\\("${key}"`).test(kotlinWire)

describe('the wire, in Swift and Kotlin', () => {
  const keys = [...new Set([...WIRE_KEYS.run, ...WIRE_KEYS.block, ...WIRE_KEYS.message, ...WIRE_KEYS.tail, ...WIRE_KEYS.attachment])]

  it.each(keys)('both decoders read %s', key => {
    expect(swiftReads(key)).toBe(true)
    expect(kotlinReads(key)).toBe(true)
  })

  it.each([...WIRE_KEYS.kinds])('both decoders know the block kind %s', kind => {
    expect(swiftWire).toContain(`case "${kind}":`)
    expect(kotlinWire).toContain(`"${kind}" ->`)
  })
})

describe('the scroll math, in Swift', () => {
  const functions = Object.entries(Scroll).filter(([, value]) => typeof value === 'function').map(([name]) => name)

  it('has the four functions', () => {
    expect(functions.sort()).toEqual(['distanceToLatest', 'pinnedOffset', 'replyRoom', 'showsLatest'])
  })

  it.each(functions)('Swift has %s', name => {
    expect(swiftScroll).toMatch(new RegExp(`static func ${name}\\(`))
  })

  it('Swift has the same thresholds', () => {
    expect(swiftScroll).toContain(`static let latestShow: CGFloat = ${Scroll.LATEST_SHOW}`)
    expect(swiftScroll).toContain(`static let latestHide: CGFloat = ${Scroll.LATEST_HIDE}`)
  })

  it('the surface uses each of them', () => {
    const surface = read('ios/ChatSurface.swift')
    for (const name of functions) expect(surface).toContain(`ChatScrollMath.${name}(`)
  })
})

describe('events, in Swift and Kotlin', () => {
  it('the spec names eleven kinds', () => {
    expect(eventKinds).toEqual([
      'send',
      'changeText',
      'micPressed',
      'attachPressed',
      'stopPressed',
      'linkPressed',
      'contextAction',
      'scrolledAway',
      'askAbout',
      'attachmentsPicked',
      'attachmentRemoved',
    ])
  })

  /** Android picks no photos itself (Files only, through JavaScript), so it never sends this one. */
  const iosOnly = new Set(['attachmentsPicked'])

  it.each(eventKinds)('both views send %s', kind => {
    // Nitrogen writes union cases in lower case in Swift and upper case in Kotlin.
    expect(swiftViews).toMatch(new RegExp(`emit\\(\\.${kind.toLowerCase()}\\b`))
    if (iosOnly.has(kind)) expect(kotlinViews).not.toContain(`ChatViewEventKind.${kind.toUpperCase()}`)
    else expect(kotlinViews).toContain(`ChatViewEventKind.${kind.toUpperCase()}`)
  })

  it('both views send every message action', () => {
    for (const action of ['copy', 'retry', 'good', 'bad', 'share', 'edit']) {
      expect(swiftViews).toContain(`"${action}"`)
      expect(kotlinViews).toContain(`action = "${action}"`)
    }
  })

  it('both composers offer Files through JavaScript; iOS also picks photos and the camera itself', () => {
    expect(swiftViews).toMatch(/emit\(\.attachpressed, action: "files"\)/)
    expect(kotlinViews).toContain('ChatViewEventKind.ATTACHPRESSED, action = "files"')
    expect(swiftViews).toContain('PHPickerViewController')
    expect(swiftViews).toContain('UIImagePickerController.isSourceTypeAvailable(.camera)')
  })

  it('the iOS reply text is selectable, with Ask Sam about this in its edit menu', () => {
    const cell = read('ios/ChatMessageCell.swift')
    expect(cell).toContain('isSelectable = true')
    expect(cell).toContain('editMenuForTextIn')
    expect(cell).toContain('"Ask Sam about this"')
    expect(cell).not.toContain('isSelectable = false')
  })
})
