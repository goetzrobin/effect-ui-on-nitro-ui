/**
 * The `morph` element: a view with an outline under its content. The host
 * hands the outline to nitro-fluid's `shape`, only when it changed, with
 * the element's spring. Without the module it stands in a round view of
 * the fill colour.
 */
import { describe, expect, it } from 'vitest'

import { makeHost } from '../src/NitroHost.ts'
import { type FakePhoneOptions, type FakeView, makeFakePhone } from '../src/testing/FakeNitro.ts'

const square = [0, 0, 40, 0, 40, 40, 0, 40]
const diamond = [20, 0, 40, 20, 20, 40, 0, 20]

const start = (options: FakePhoneOptions = {}) => {
  const phone = makeFakePhone(options)
  const { host, root, service } = makeHost(phone, phone.root)
  const node = host.createElement('morph', {})
  host.insertBefore(root, node, undefined)
  host.commit?.()
  const view = service.viewOf(node as never) as FakeView
  const set = (name: string, value: unknown) => {
    host.setProp(node, name, value)
    host.commit?.()
  }
  return { phone, view, set }
}

describe('the morph element', () => {
  it('gives the outline to Fluid, with the colours as numbers and the spring as Fluid takes it', () => {
    const { phone, view, set } = start()
    set('morphSpring', { duration: 0.6, damping: 0.7 })
    set('outline', { points: square, fill: '#336699' })
    const fluid = phone.fluid!
    expect(fluid.shapeOf(view)).toEqual({ points: square, fill: 0x336699ff, stroke: 0, lineWidth: 0 })
    set('outline', { points: diamond, fill: '#336699', stroke: '#111111', lineWidth: 2 })
    expect(fluid.shapes.at(-1)).toMatchObject({
      to: { points: diamond, fill: 0x336699ff, stroke: 0x111111ff, lineWidth: 2 },
      spring: { duration: 0.6, dampingRatio: 0.7 },
    })
  })

  it('sends nothing for a redraw with an equal outline', () => {
    const { phone, set } = start()
    set('outline', { points: square, fill: '#336699' })
    set('outline', { points: [...square], fill: '#336699' })
    expect(phone.fluid!.shapes).toHaveLength(1)
  })

  it('without nitro-fluid, a round view of the fill colour stands in', () => {
    const { view, set } = start({ fluid: false })
    set('outline', { points: square, fill: '#336699' })
    expect(view.backgroundColor).toBe(0x336699ff)
    expect(view.cornerRadius).toBe(20)
  })
})
