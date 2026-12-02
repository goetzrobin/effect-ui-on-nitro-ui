/**
 * The `shader` element: the host passes parameters to nitro-shader-view's
 * view, sends a phase target only when a new one is asked for, and stands
 * in a plain view it animates with `View.animate` when the app has no
 * shader view.
 */
import { describe, expect, it } from 'vitest'

import { makeHost } from '../src/NitroHost.ts'
import { AnimationCurve } from '../src/nitro/types.ts'
import { type FakePhoneOptions, type FakeView, makeFakePhone } from '../src/testing/FakeNitro.ts'

const start = (options: FakePhoneOptions = {}) => {
  const phone = makeFakePhone(options)
  const { host, root, service } = makeHost(phone, phone.root)
  const node = host.createElement('shader', {})
  host.insertBefore(root, node, undefined)
  host.commit?.()
  const view = service.viewOf(node as never) as FakeView
  const set = (name: string, value: unknown) => {
    host.setProp(node, name, value)
    host.commit?.()
  }
  return { phone, view, set }
}

describe('the shader element', () => {
  it('is a shader view, and its parameters reach it', () => {
    const { view, set } = start()
    expect(view.kind).toBe('ShaderView')
    set('shader', 'breath')
    set('color', '#336699')
    set('backdrop', '#ffffff')
    set('intensity', 0.4)
    set('paused', true)
    expect(view.shader).toBe('breath')
    expect(view.color).toBe(0x336699ff)
    expect(view.backdrop).toBe(0xffffffff)
    expect(view.intensity).toBe(0.4)
    expect(view.paused).toBe(true)
    set('paused', undefined)
    expect(view.paused).toBe(false)
  })

  it('the dot shaders get their count, dot size and idle', () => {
    const { view, set } = start()
    set('shader', 'sphere')
    set('count', 420)
    set('dotSize', 0.01)
    set('idle', true)
    expect(view.shader).toBe('sphere')
    expect(view.count).toBe(420)
    expect(view.dotSize).toBe(0.01)
    expect(view.idle).toBe(true)
    set('idle', undefined)
    expect(view.idle).toBe(false)
  })

  it('sends a phase target once per step, even when the value repeats, and never for a redraw with the same step', () => {
    const { phone, view, set } = start()
    set('phase', { value: 1, seconds: 4, step: 1 })
    phone.advance(4000)
    // A new object for the same step: a redraw, not a new target.
    set('phase', { value: 1, seconds: 4, step: 1 })
    set('phase', { value: 1, seconds: 4, step: 2 })
    set('phase', { value: 0, seconds: 8, step: 3 })
    expect(view.phaseTargets).toEqual([
      { target: 1, seconds: 4, at: 0 },
      { target: 1, seconds: 4, at: 4000 },
      { target: 0, seconds: 8, at: 4000 },
    ])
  })

  it('without nitro-shader-view: a plain view that grows and shrinks with View.animate, and pauses with it', () => {
    const { phone, view, set } = start({ shader: 'none' })
    expect(view.kind).toBe('View')
    set('shader', 'breath')
    set('color', '#336699')
    expect(view.backgroundColor).toBe(0x336699ff)
    set('phase', { value: 0, seconds: 0, step: 1 })
    expect(view.scale.x).toBe(0.5)
    expect(view.animations).toHaveLength(0)
    set('phase', { value: 1, seconds: 4, step: 2 })
    expect(view.animations).toHaveLength(1)
    const grow = view.animations[0]!
    expect(grow.duration).toBe(4)
    expect(phone.log).toContain(`#${view.id} View.animate(4, ${AnimationCurve.EaseInOut})`)
    expect(grow.state).toBe('started')
    expect(view.scale).toEqual({ x: 1, y: 1, z: 1 })

    const linesOf = (run: () => void) => {
      const before = phone.log.length
      run()
      return phone.log.slice(before)
    }
    phone.advance(1000)
    expect(linesOf(() => set('paused', true))).toContain(`#${view.id} View.pauseAnimation()`)
    // Paused time does not count: after a long pause it still has 3 s to run.
    phone.advance(10_000)
    expect(linesOf(() => set('paused', false))).toContain(`#${view.id} View.startAnimation()`)
    phone.advance(2000)
    expect(linesOf(() => set('paused', true))).toContain(`#${view.id} View.pauseAnimation()`)
    set('paused', false)

    // Past its end, pausing has nothing to stop.
    phone.advance(1500)
    expect(linesOf(() => set('paused', true)).some(line => line.includes('pauseAnimation'))).toBe(false)
  })

  it('a new target stops the running animation where it is before the next one starts', () => {
    const { phone, view, set } = start({ shader: 'none' })
    set('phase', { value: 1, seconds: 4, step: 1 })
    phone.advance(1000)
    set('phase', { value: 0, seconds: 4, step: 2 })
    expect(view.animations[0]!.state).toBe('stopped')
    expect(view.animations[1]!.state).toBe('started')
  })
})
