/**
 * The scroll rules of the native chat view, as plain numbers. The Swift
 * view runs the same functions (`ios/ChatScrollMath.swift`);
 * `test/sources.test.ts` checks the names and thresholds match.
 */
import { describe, expect, it } from 'vitest'

import { distanceToLatest, LATEST_HIDE, LATEST_SHOW, pinnedOffset, replyRoom, showsLatest } from '../src/scroll.ts'

/** A phone: 800 points tall, 8 on top, 100 covered by the composer at the bottom. */
const BOUNDS = 800
const TOP = 8
const COVER = 100
const VIEWPORT = BOUNDS - TOP - COVER

describe('the latest button', () => {
  it('counts reply room as content: pinned at the top with room under it is at the latest', () => {
    // History 1200 tall, the sent message starts at 1000 and is 80 tall, the reply is 40 so far.
    const content = 1000 + 80 + 40
    const room = replyRoom({ viewport: VIEWPORT, contentHeight: content, pinnedTop: 1000 })
    expect(room).toBe(VIEWPORT - 120)
    const offset = pinnedOffset({ pinnedTop: 1000, insetTop: TOP })
    const distance = distanceToLatest({ offset, contentHeight: content, insetBottom: COVER + room, boundsHeight: BOUNDS })
    expect(distance).toBe(0)
    expect(showsLatest({ shown: false, distance, isSendScrolling: false })).toBe(false)
  })

  it('without the room the same offset would look far from the end', () => {
    const content = 1000 + 80 + 40
    const offset = pinnedOffset({ pinnedTop: 1000, insetTop: TOP })
    // The old rule: the end of the content (1120) against the visible bottom (offset + 800 - 100).
    expect(content - (offset + BOUNDS - COVER)).toBeLessThan(0)
    // A bug that leaves out the room counts a negative distance as 0 and still works, so check the room matters
    // when the content is longer: a reply of 600 leaves no room, and the end is below.
    const long = 1000 + 80 + 600
    const room = replyRoom({ viewport: VIEWPORT, contentHeight: long, pinnedTop: 1000 })
    expect(room).toBe(12)
    expect(distanceToLatest({ offset, contentHeight: long, insetBottom: COVER + room, boundsHeight: BOUNDS })).toBe(0)
  })

  it('shows beyond 120 points and hides within 40, keeping its state in between', () => {
    expect([LATEST_SHOW, LATEST_HIDE]).toEqual([120, 40])
    expect(showsLatest({ shown: false, distance: 100, isSendScrolling: false })).toBe(false)
    expect(showsLatest({ shown: false, distance: 121, isSendScrolling: false })).toBe(true)
    expect(showsLatest({ shown: true, distance: 100, isSendScrolling: false })).toBe(true)
    expect(showsLatest({ shown: true, distance: 41, isSendScrolling: false })).toBe(true)
    expect(showsLatest({ shown: true, distance: 39, isSendScrolling: false })).toBe(false)
  })

  it('never shows while the sent message scrolls to the top', () => {
    expect(showsLatest({ shown: false, distance: 5000, isSendScrolling: true })).toBe(false)
    expect(showsLatest({ shown: true, distance: 5000, isSendScrolling: true })).toBe(false)
  })

  it('a distance is never negative', () => {
    expect(distanceToLatest({ offset: 500, contentHeight: 100, insetBottom: 0, boundsHeight: 800 })).toBe(0)
  })
})

describe('reply room', () => {
  it('shrinks by exactly what the reply grows, so the highest offset stays put', () => {
    const pinnedTop = 1000
    let content = 1000 + 80
    let room = replyRoom({ viewport: VIEWPORT, contentHeight: content, pinnedTop })
    const highest = () => content + COVER + room - BOUNDS
    const start = highest()
    for (const growth of [22, 22, 44, 0, 66, 22]) {
      const before = room
      content += growth
      room = replyRoom({ viewport: VIEWPORT, contentHeight: content, pinnedTop })
      expect(before - room).toBe(growth)
      expect(highest()).toBe(start)
    }
  })

  it('is used up, then the reply grows below without moving anything', () => {
    const pinnedTop = 1000
    const content = 1000 + 80 + VIEWPORT
    expect(replyRoom({ viewport: VIEWPORT, contentHeight: content, pinnedTop })).toBe(0)
    expect(replyRoom({ viewport: VIEWPORT, contentHeight: content + 300, pinnedTop })).toBe(0)
  })

  it('holds the pinned message at the top of the viewport', () => {
    expect(pinnedOffset({ pinnedTop: 1000, insetTop: TOP })).toBe(992)
  })
})
