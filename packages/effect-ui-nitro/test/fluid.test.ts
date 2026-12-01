/**
 * Fluid motion in the host: `.motion(...)` and a `.drag(...)` on a view the
 * Fluid module moves, on the fake phone and its FakeFluid.
 */
import { rubberBand } from 'nitro-fluid/motion'
import { transform } from 'nitro-fluid/types'
import { describe, expect, it } from 'vitest'

import { makeHost } from '../src/NitroHost.ts'
import { type FakePhoneOptions, type FakeView, makeFakePhone } from '../src/testing/FakeNitro.ts'

const SPRING = { duration: 0.5, damping: 1 }

const start = (options: FakePhoneOptions = {}) => {
  const phone = makeFakePhone(options)
  const handle = makeHost(phone, phone.root)
  const { host, root } = handle
  const calls: Array<{ event: string; payload: any }> = []
  const dispatch = (event: string, _handler: unknown, payload: unknown) => {
    calls.push({ event, payload })
    return true
  }
  const card = host.createElement('view', {})
  host.setEvents(card, { dragEnd: 'Dropped', motionEnd: 'Settled' }, dispatch, {})
  host.insertBefore(root, card, undefined)
  const viewOf = () => handle.service.viewOf(card as never) as FakeView
  const fluid = phone.fluid!
  return { phone, host, card, calls, viewOf, fluid }
}

describe('.motion(...)', () => {
  it('the first draw puts the view at `to`; a new `to` springs there from where it is, at the given velocity', () => {
    const { host, card, viewOf, fluid } = start()
    host.setProp(card, 'motion', { to: { x: 40, scale: 0.9 } })
    host.commit?.()
    expect(fluid.springs).toHaveLength(0)
    expect(fluid.current(viewOf())).toEqual(transform({ x: 40, scale: 0.9 }))
    host.setProp(card, 'motion', { to: { x: 240 }, spring: SPRING, velocity: { x: 1000 } })
    expect(fluid.springs).toHaveLength(1)
    const made = fluid.springs[0]!
    expect(made.from).toEqual(transform({ x: 40, scale: 0.9 }))
    expect(made.to).toEqual(transform({ x: 240 }))
    expect(made.spring).toEqual({ duration: 0.5, dampingRatio: 1 })
    expect(made.relative.x).toBe(5)
  })

  it('the same `to` and `id` again starts nothing; a new `id` starts a new spring', () => {
    const { host, card, fluid } = start()
    const first = { to: { y: 0 }, id: 1 }
    host.setProp(card, 'motion', first)
    host.setProp(card, 'motion', { to: { y: 0 }, id: 1 })
    expect(fluid.springs).toHaveLength(0)
    host.setProp(card, 'motion', { to: { y: 0 }, id: 2, velocity: { y: -300 } })
    expect(fluid.springs).toHaveLength(1)
  })

  it('motionEnd comes when the spring settles, with its id and where it ended', () => {
    const { phone, host, card, calls } = start()
    host.setProp(card, 'motion', { to: { x: 0 } })
    host.setProp(card, 'motion', { to: { x: 300 }, spring: SPRING, id: 'throw' })
    phone.advance(400)
    expect(calls).toEqual([])
    phone.advance(100)
    expect(calls).toEqual([{ event: 'motionEnd', payload: { ...transform({ x: 300 }), id: 'throw', finished: true } }])
  })

  it('a view taken off screen mid-spring sends no motionEnd when the spring ends', () => {
    const { phone, host, card, calls } = start()
    host.setProp(card, 'motion', { to: { x: 0 } })
    host.commit?.()
    host.setProp(card, 'motion', { to: { x: 300 }, spring: SPRING, id: 'throw' })
    host.remove(card)
    host.commit?.()
    phone.advance(1000)
    expect(calls).toEqual([])
  })

  it('without the Fluid module the view jumps, with what Nitro UI views can do', () => {
    const { phone, host, card, viewOf } = start({ fluid: false })
    host.setProp(card, 'motion', { to: { x: 10, y: 20, scale: 0.5, rotationZ: 12, rotationY: 90 } })
    const id = viewOf().id
    expect(phone.log.slice(-3)).toEqual([
      `#${id} View.setTranslation(10, 20, 0)`,
      `#${id} View.setScale(0.5, 0.5, 1)`,
      `#${id} View.setRotation(12)`,
    ])
  })
})

describe('.drag(...) on a view with .motion(...)', () => {
  it('each step is one Fluid set with no event; the finger\'s velocity carries into the spring home', () => {
    const { phone, host, card, calls, viewOf, fluid } = start()
    host.setProp(card, 'motion', { to: {}, id: 0 })
    host.setProp(card, 'drag', { springBack: SPRING })
    host.commit?.()
    const view = viewOf()
    phone.pan(view, 'began', { x: 0, y: 0 })
    phone.pan(view, 'changed', { x: 60, y: 10 })
    expect(fluid.current(view)).toEqual(transform({ x: 60, y: 10 }))
    expect(calls).toEqual([])
    phone.pan(view, 'ended', { x: 80, y: 12 }, { x: 900, y: -200 })
    expect(calls).toEqual([
      {
        event: 'dragEnd',
        payload: { translationX: 80, translationY: 12, velocityX: 900, velocityY: -200, rotationY: 0, velocityRotationY: 0 },
      },
    ])
    const home = fluid.springs.at(-1)!
    expect(home.from).toEqual(transform({ x: 80, y: 12 }))
    expect(home.to).toEqual(transform())
    expect(home.velocity).toMatchObject({ x: 900, y: -200 })
    // Let go moving away from home: the spring starts going away, at 900 / -80 of the distance per second.
    expect(home.relative.x).toBeCloseTo(900 / -80, 6)
  })

  it('a finger on a view mid-spring stops it where it is, says so, and drags from there', () => {
    const { phone, host, card, calls, viewOf, fluid } = start()
    host.setProp(card, 'motion', { to: { x: 0 } })
    host.setProp(card, 'drag', {})
    host.commit?.()
    host.setProp(card, 'motion', { to: { x: 400 }, spring: SPRING, id: 'throw' })
    phone.advance(60)
    const view = viewOf()
    const mid = fluid.current(view).x
    expect(mid).toBeGreaterThan(20)
    expect(mid).toBeLessThan(380)
    phone.pan(view, 'began', { x: 0, y: 0 })
    expect(fluid.springs[0]!.state).toBe('stopped')
    expect(calls).toEqual([{ event: 'motionEnd', payload: { ...transform({ x: mid }), id: 'throw', finished: false } }])
    phone.advance(1000)
    expect(fluid.current(view).x).toBe(mid)
    phone.pan(view, 'changed', { x: -15, y: 0 })
    expect(fluid.current(view).x).toBeCloseTo(mid - 15, 9)
  })

  it('past its bounds the view follows the finger less and less (rubber band)', () => {
    const { phone, host, card, viewOf, fluid } = start()
    host.setProp(card, 'motion', { to: {} })
    host.setProp(card, 'drag', { axis: 'y', bounds: { minY: -500, maxY: 0, dimension: 300 } })
    host.commit?.()
    const view = viewOf()
    phone.pan(view, 'began', { x: 0, y: 0 })
    phone.pan(view, 'changed', { x: 40, y: -200 })
    expect(fluid.current(view)).toEqual(transform({ y: -200 }))
    phone.pan(view, 'changed', { x: 40, y: 100 })
    expect(fluid.current(view).y).toBeCloseTo(rubberBand(100, 300), 9)
    phone.pan(view, 'changed', { x: 40, y: -600 })
    expect(fluid.current(view).y).toBeCloseTo(-500 + rubberBand(-100, 300), 9)
  })

  it('turn: a sideways drag turns the view about its vertical axis instead of moving it', () => {
    const { phone, host, card, calls, viewOf, fluid } = start()
    host.setProp(card, 'motion', { to: { rotationY: 180 } })
    host.setProp(card, 'drag', { turn: 0.5 })
    host.commit?.()
    const view = viewOf()
    phone.pan(view, 'began', { x: 0, y: 0 })
    phone.pan(view, 'changed', { x: -100, y: 30 })
    expect(fluid.current(view)).toEqual(transform({ rotationY: 130, y: 30 }))
    phone.pan(view, 'ended', { x: -120, y: 30 }, { x: -800, y: 0 })
    expect(calls.at(-1)!.payload).toMatchObject({ rotationY: 120, velocityRotationY: -400 })
  })

  it('tilt: the view leans in proportion to how far it moved sideways', () => {
    const { phone, host, card, viewOf, fluid } = start()
    host.setProp(card, 'motion', { to: {} })
    host.setProp(card, 'drag', { tilt: 0.05 })
    host.commit?.()
    const view = viewOf()
    phone.pan(view, 'began', { x: 0, y: 0 })
    phone.pan(view, 'changed', { x: 200, y: 0 })
    expect(fluid.current(view).rotationZ).toBeCloseTo(10, 9)
  })
})
