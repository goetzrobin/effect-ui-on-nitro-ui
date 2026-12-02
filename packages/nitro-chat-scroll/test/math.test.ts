import { describe, expect, it } from 'vitest'

import {
  bottomOffset,
  coverFor,
  isAtBottom,
  maxOffset,
  offsetForCover,
  pinnedOffset,
  replySpace,
  reportDelay,
} from '../src/math'

// A list 700 points tall. The person's message runs from 900 to 960; the
// reply starts at 960 and is empty so far.
const PIN = { pinTop: 900, pinBottom: 960, topGap: 8, maxPinnedHeight: 120 }

describe('the space left for the reply', () => {
  it('lets the sent message sit at the top: the space fills the rest of the viewport', () => {
    const space = replySpace({ viewport: 700, contentHeight: 960, ...PIN })
    expect(space).toBe(632)
    expect(pinnedOffset(900, 960, 8, 120)).toBe(892)
    // The list can scroll exactly that far, and no further.
    expect(maxOffset(960, space, 700)).toBe(892)
  })

  it('shrinks as the reply grows, so the furthest offset, and so the message, does not move', () => {
    for (const reply of [0, 120, 300, 631]) {
      const contentHeight = 960 + reply
      const space = replySpace({ viewport: 700, contentHeight, ...PIN })
      expect(space).toBe(632 - reply)
      expect(maxOffset(contentHeight, space, 700)).toBe(892)
    }
  })

  it('is gone once the reply is taller than what is left of the viewport, and never below 0', () => {
    expect(replySpace({ viewport: 700, contentHeight: 960 + 632, ...PIN })).toBe(0)
    expect(replySpace({ viewport: 700, contentHeight: 960 + 2000, ...PIN })).toBe(0)
  })

  it('shows only the last part of a tall message, so the reply has room', () => {
    // 300 points tall: only its last 120 points are kept on screen.
    expect(pinnedOffset(900, 1200, 8, 120)).toBe(1072)
    expect(replySpace({ viewport: 700, contentHeight: 1200, pinTop: 900, pinBottom: 1200, topGap: 8, maxPinnedHeight: 120 })).toBe(572)
  })

  it('never asks for an offset above the top of the content', () => {
    expect(pinnedOffset(0, 40, 8, 120)).toBe(0)
  })
})

describe('the bottom', () => {
  it('jump to latest puts the end of the messages at the bottom of the viewport, not into the space', () => {
    expect(bottomOffset(2000, 700)).toBe(1300)
    expect(bottomOffset(300, 700)).toBe(0)
  })

  it('is at the bottom when the end of the messages is in view, within the tolerance', () => {
    expect(isAtBottom(1300, 2000, 700, 24)).toBe(true)
    expect(isAtBottom(1276, 2000, 700, 24)).toBe(true)
    expect(isAtBottom(1275, 2000, 700, 24)).toBe(false)
    // A list shorter than its viewport is always at the bottom.
    expect(isAtBottom(0, 300, 700, 0)).toBe(true)
  })

  it('a reply that grows past the bottom of a pinned list leaves the bottom', () => {
    expect(isAtBottom(892, 960, 700, 24)).toBe(true)
    expect(isAtBottom(892, 960 + 700, 700, 24)).toBe(false)
  })
})

describe('the keyboard', () => {
  it('covers the list from the dock bottom up to the keyboard top', () => {
    expect(coverFor(500, 810)).toBe(310)
    expect(coverFor(900, 810)).toBe(0)
  })

  it('opening keeps what was at the bottom of the viewport in view: offset and cover move together', () => {
    const offset = offsetForCover({ offset: 1300, oldCover: 0, newCover: 300, listHeight: 700, contentHeight: 2000, space: 0 })
    expect(offset).toBe(1600)
    expect(offset + (700 - 300)).toBe(2000)
  })

  it('closing gives back the room above', () => {
    expect(offsetForCover({ offset: 1600, oldCover: 300, newCover: 0, listHeight: 700, contentHeight: 2000, space: 0 })).toBe(1300)
  })

  it('a pinned message stays where it is: the space takes the keyboard instead', () => {
    // With the keyboard up the viewport is 400, so the space is 400 - 8 - 60.
    const space = replySpace({ viewport: 400, contentHeight: 960, ...PIN })
    expect(space).toBe(332)
    expect(offsetForCover({ offset: 892, oldCover: 0, newCover: 300, listHeight: 700, contentHeight: 960, space })).toBe(892)
  })

  it('a short conversation stays at the top', () => {
    expect(offsetForCover({ offset: 0, oldCover: 0, newCover: 300, listHeight: 700, contentHeight: 300, space: 0 })).toBe(0)
  })
})

describe('reports while the list moves', () => {
  it('come at most once per throttle', () => {
    expect(reportDelay(1000, undefined, 100)).toBe(0)
    expect(reportDelay(1000, 950, 100)).toBe(50)
    expect(reportDelay(1000, 800, 100)).toBe(0)
  })
})
