/**
 * Every operation of the Host, called the way Effect UI's renderer calls
 * them, and checked against the views the fake phone holds.
 */
import { describe, expect, it } from 'vitest'

import { makeHost } from '../src/NitroHost.ts'
import { fakeLayout } from '../src/testing/FakeLayout.ts'
import { type FakeLongPress, type FakeView, makeFakePhone, tree } from '../src/testing/FakeNitro.ts'

const start = () => {
  const phone = makeFakePhone()
  const handle = makeHost(phone, phone.root)
  const { host, root } = handle
  const viewOf = (node: unknown) => handle.service.viewOf(node as never) as FakeView
  const calls: Array<{ event: string; payload: unknown }> = []
  const dispatch = (event: string, _handler: unknown, payload: unknown) => {
    calls.push({ event, payload })
    return true
  }
  return { phone, handle, host, root, viewOf, calls, dispatch }
}

describe('NitroHost as a Renderer.Host', () => {
  it('says what it shows: the nitro vocabulary, a controlled text field value, and mounts', () => {
    const { host } = start()
    expect(host.elements).toEqual(['nitro'])
    expect([...host.controlled]).toEqual(['value'])
    expect(host.runsMounts).toBe(true)
    expect(host.head).toBeUndefined()
  })

  it('createElement, setProp and insertBefore build views; commit lays out once at the screen size', () => {
    const { phone, host, root, viewOf } = start()
    const view = host.createElement('view', {})
    host.setProp(view, 'layout', { padding: 8, flexDirection: 'row' })
    host.setProp(view, 'style', { background: '#ff0000', opacity: 0.5 })
    host.insertBefore(root, view, undefined)
    const solvesBefore = fakeLayout().solves.length
    host.commit?.()
    expect(tree(phone.root)).toBe('View\n  View')
    const native = viewOf(view)
    expect(native.backgroundColor).toBe(0xff0000ff)
    expect(native.opacity).toBe(0.5)
    expect(native.updates).toBe(1)
    const node = fakeLayout().node(native.layoutNodePtr)
    expect(node.values['Padding:0']).toEqual([8, 0])
    expect(node.values['FlexDirection']).toEqual([1])
    expect(node.parent).toBe(fakeLayout().node(phone.root.layoutNodePtr))
    const solves = fakeLayout().solves.slice(solvesBefore)
    expect(solves).toHaveLength(1)
    expect(solves[0]).toMatchObject({ width: 390, height: 844 })
  })

  it('text: words go into the label at commit, nested text adds its words, setText changes them', () => {
    const { phone, host, root } = start()
    const label = host.createElement('text', {})
    const one = host.createText('Hello ')
    const inner = host.createElement('text', {})
    const two = host.createText('world')
    host.insertBefore(inner, two, undefined)
    host.insertBefore(label, one, undefined)
    host.insertBefore(label, inner, undefined)
    host.insertBefore(root, label, undefined)
    expect(phone.root.allText()).toEqual([])
    host.commit?.()
    // One label: the inner text is not a view of its own on screen.
    expect(tree(phone.root)).toBe('View\n  Label "Hello world"')
    host.setText(two, 'there')
    host.commit?.()
    expect(phone.root.allText()).toEqual(['Hello there'])
    host.remove(one)
    host.commit?.()
    expect(phone.root.allText()).toEqual(['there'])
  })

  it('a text style sets the label: colour, size and weight, and the shared look', () => {
    const { host, root, viewOf } = start()
    const label = host.createElement('text', {})
    host.setProp(label, 'style', { color: '#102030', fontSize: 22, fontWeight: 'bold', opacity: 0.8 })
    host.setProp(label, 'numberOfLines', 2)
    host.insertBefore(root, label, undefined)
    host.commit?.()
    const native = viewOf(label)
    expect([native.color, native.fontSize, native.fontWeight, native.opacity, native.numberOfLines]).toEqual([
      0x102030ff, 22, 'bold', 0.8, 2,
    ])
    host.setProp(label, 'style', { fontSize: 22 })
    host.commit?.()
    // Taken away: back to Nitro UI's defaults.
    expect([native.color, native.fontWeight, native.opacity]).toEqual([0x000000ff, 'regular', 1])
  })

  it('insertBefore with a reference, a move, parentOf, nextOf and remove keep both trees in order', () => {
    const { phone, host, root, viewOf } = start()
    const parent = host.createElement('view', {})
    const [a, b, c] = ['a', 'b', 'c'].map(id => {
      const node = host.createElement('view', {})
      host.setProp(node, 'testID', id)
      return node
    }) as [any, any, any]
    host.insertBefore(parent, a, undefined)
    host.insertBefore(parent, c, undefined)
    host.insertBefore(parent, b, c)
    host.insertBefore(root, parent, undefined)
    host.commit?.()
    const order = () => viewOf(parent).children.map(child => child.id)
    const ids = (...nodes: Array<unknown>) => nodes.map(node => viewOf(node).id)
    expect(order()).toEqual(ids(a, b, c))
    expect(host.parentOf(b)).toBe(parent)
    expect(host.nextOf(a)).toBe(b)
    expect(host.nextOf(c)).toBeUndefined()
    host.insertBefore(parent, c, a)
    expect(order()).toEqual(ids(c, a, b))
    const layoutChildren = fakeLayout().node(viewOf(parent).layoutNodePtr).children.map(each => each.handle)
    expect(layoutChildren).toEqual([c, a, b].map(node => viewOf(node).layoutNodePtr))
    host.remove(a)
    expect(order()).toEqual(ids(c, b))
    expect(host.parentOf(a)).toBeUndefined()
    expect(phone.log.some(line => line.includes(`removeChild(#${viewOf(a).id})`))).toBe(true)
  })

  it('a text node between views has no view: a view inserted before it goes after the views before it', () => {
    const { host, root, viewOf } = start()
    const parent = host.createElement('view', {})
    const first = host.createElement('view', {})
    const blank = host.createText('')
    const last = host.createElement('view', {})
    host.insertBefore(parent, first, undefined)
    host.insertBefore(parent, blank, undefined)
    host.insertBefore(parent, last, undefined)
    host.insertBefore(root, parent, undefined)
    const middle = host.createElement('view', {})
    host.insertBefore(parent, middle, blank)
    expect(viewOf(parent).children.map(child => child.id)).toEqual([first, middle, last].map(node => viewOf(node).id))
  })

  it('a shelf (createContainer) holds views off screen; moving them back puts them on screen', () => {
    const { phone, host, root } = start()
    const shelf = host.createContainer!()
    const kept = host.createElement('text', {})
    host.insertBefore(kept, host.createText('kept'), undefined)
    host.insertBefore(root, kept, undefined)
    host.commit?.()
    expect(phone.root.allText()).toEqual(['kept'])
    host.insertBefore(shelf, kept, undefined)
    host.commit?.()
    expect(phone.root.allText()).toEqual([])
    host.insertBefore(root, kept, undefined)
    host.commit?.()
    expect(phone.root.allText()).toEqual(['kept'])
  })

  it('a scroll view keeps its children in its content view, with Nitro UI default layout', () => {
    const { phone, host, root, viewOf } = start()
    const scroll = host.createElement('scrollView', {})
    const child = host.createElement('view', {})
    host.insertBefore(scroll, child, undefined)
    host.insertBefore(root, scroll, undefined)
    host.commit?.()
    expect(tree(phone.root)).toBe('View\n  ScrollView\n    ScrollViewContent\n      View')
    const values = fakeLayout().node(viewOf(scroll).layoutNodePtr).values
    expect(values['FlexGrow']).toEqual([1])
    expect(values['Overflow']).toEqual([2])
  })

  it('press: a tap recogniser is set once; a tap dispatches press with the stored handler', () => {
    const { phone, host, root, viewOf, calls, dispatch } = start()
    const button = host.createElement('pressable', {})
    host.setEvents(button, { press: 'Pressed' }, dispatch, {})
    host.insertBefore(root, button, undefined)
    host.commit?.()
    const native = viewOf(button)
    expect(native.recognizers.map(each => each.kind)).toEqual(['Tap'])
    phone.tap(native)
    expect(calls).toEqual([{ event: 'press', payload: {} }])
    // A re-render gives the same names again: the recognisers stay.
    const setsBefore = phone.log.filter(line => line.includes('setGestureRecognizers')).length
    host.setEvents(button, { press: 'PressedAgain' }, dispatch, {})
    host.commit?.()
    expect(phone.log.filter(line => line.includes('setGestureRecognizers')).length).toBe(setsBefore)
  })

  it('pressIn and pressOut: a zero-delay press recogniser, the pressed look while the finger is down', () => {
    const { phone, host, root, viewOf, calls, dispatch } = start()
    const button = host.createElement('pressable', {})
    host.setProp(button, 'style', { opacity: 1 })
    host.setProp(button, 'pressedStyle', { opacity: 0.4 })
    host.setEvents(button, { press: 'P', pressIn: 'I', pressOut: 'O' }, dispatch, {})
    host.insertBefore(root, button, undefined)
    host.commit?.()
    const native = viewOf(button)
    expect(native.recognizers.map(each => each.kind)).toEqual(['LongPress'])
    expect((native.recognizers[0] as FakeLongPress).minimumPressDuration).toBe(0)
    phone.touch(native, 'down')
    expect(native.opacity).toBe(0.4)
    expect(calls.map(call => call.event)).toEqual(['pressIn'])
    phone.touch(native, 'up')
    expect(native.opacity).toBe(1)
    expect(calls.map(call => call.event)).toEqual(['pressIn', 'pressOut', 'press'])
    phone.touch(native, 'down')
    phone.touch(native, 'cancel')
    expect(calls.map(call => call.event).slice(3)).toEqual(['pressIn', 'pressOut'])
    // Each render gives a new pressedStyle object: the recognisers stay.
    const sets = () => phone.log.filter(line => line.includes('setGestureRecognizers')).length
    const before = sets()
    host.setProp(button, 'pressedStyle', { opacity: 0.4 })
    host.commit?.()
    expect(sets()).toBe(before)
  })

  it('pan: the payload carries the state and how far the finger moved', () => {
    const { phone, host, root, viewOf, calls, dispatch } = start()
    const box = host.createElement('view', {})
    host.setEvents(box, { pan: 'Panned' }, dispatch, {})
    host.insertBefore(root, box, undefined)
    host.commit?.()
    phone.pan(viewOf(box), 'began', { x: 0, y: 0 })
    phone.pan(viewOf(box), 'changed', { x: 12, y: -4 })
    phone.pan(viewOf(box), 'ended', { x: 30, y: 5 })
    expect(calls.map(call => call.payload)).toEqual([
      { state: 'began', translationX: 0, translationY: 0, velocityX: 0, velocityY: 0 },
      { state: 'changed', translationX: 12, translationY: -4, velocityX: 0, velocityY: 0 },
      { state: 'ended', translationX: 30, translationY: 5, velocityX: 0, velocityY: 0 },
    ])
  })

  it('translation: jumps without translationSpring, springs with it, and a new move stops a running spring', () => {
    const { phone, host, root, viewOf } = start()
    const box = host.createElement('view', {})
    host.insertBefore(root, box, undefined)
    host.setProp(box, 'style', { opacity: 1, translateX: 40, translateY: -10 })
    host.commit?.()
    const native = viewOf(box)
    expect(native.springs).toHaveLength(0)
    expect(phone.log).toContain(`#${native.id} View.setTranslation(40, -10, 0)`)
    host.setProp(box, 'style', { opacity: 1, translateX: 0, translateY: 0, translationSpring: { duration: 0.4, damping: 0.7 } })
    host.commit?.()
    expect(native.springs.map(each => [each.duration, each.dampingRatio, each.state])).toEqual([[0.4, 0.7, 'started']])
    expect(phone.log).toContain(`#${native.id} View.setTranslation(0, 0, 0) in spring`)
    expect(native.translation).toEqual({ x: 0, y: 0, z: 0 })
    // The same translation again: no new spring.
    host.setProp(box, 'style', { opacity: 0.5, translateX: 0, translateY: 0, translationSpring: { duration: 0.4, damping: 0.7 } })
    expect(native.springs).toHaveLength(1)
    // A move while the spring runs stops it first.
    host.setProp(box, 'style', { opacity: 0.5, translateX: 5, translateY: 0 })
    expect(native.springs[0]!.state).toBe('stopped')
    expect(phone.log.slice(-2)).toEqual([`#${native.id} View.stopAnimation(true)`, `#${native.id} View.setTranslation(5, 0, 0)`])
  })

  it('drag: the pan moves the view with no event per step, one dragEnd, and springBack goes home', () => {
    const { phone, host, root, viewOf, calls, dispatch } = start()
    const tile = host.createElement('view', {})
    host.setProp(tile, 'drag', { springBack: true })
    host.setEvents(tile, { dragEnd: 'Dropped', pan: 'Panned' }, dispatch, {})
    host.insertBefore(root, tile, undefined)
    host.commit?.()
    const native = viewOf(tile)
    expect(native.recognizers.map(each => each.kind)).toEqual(['Pan'])
    phone.pan(native, 'began', { x: 0, y: 0 })
    phone.pan(native, 'changed', { x: 12, y: -4 })
    phone.pan(native, 'changed', { x: 30, y: 5 })
    expect(calls).toEqual([])
    expect(native.translation).toEqual({ x: 30, y: 5, z: 0 })
    expect(phone.log).toContain(`#${native.id} View.setTranslation(12, -4, 0)`)
    expect(native.springs).toHaveLength(0)
    phone.pan(native, 'ended', { x: 31, y: 6 }, { x: 200, y: -50 })
    expect(calls).toEqual([
      { event: 'dragEnd', payload: { translationX: 31, translationY: 6, velocityX: 200, velocityY: -50 } },
    ])
    expect(native.springs).toHaveLength(1)
    expect(phone.log).toContain(`#${native.id} View.setTranslation(0, 0, 0) in spring`)
    expect(native.translation).toEqual({ x: 0, y: 0, z: 0 })
  })

  it('drag without springBack: the view stays where it was let go, and the next drag starts there', () => {
    const { phone, host, root, viewOf, calls, dispatch } = start()
    const tile = host.createElement('view', {})
    host.setProp(tile, 'drag', {})
    host.setEvents(tile, { dragEnd: 'Dropped' }, dispatch, {})
    host.insertBefore(root, tile, undefined)
    host.commit?.()
    const native = viewOf(tile)
    phone.pan(native, 'began', { x: 0, y: 0 })
    phone.pan(native, 'ended', { x: 20, y: 10 })
    expect(native.translation).toEqual({ x: 20, y: 10, z: 0 })
    phone.pan(native, 'began', { x: 0, y: 0 })
    phone.pan(native, 'ended', { x: 5, y: 5 })
    expect(native.translation).toEqual({ x: 25, y: 15, z: 0 })
    expect(native.springs).toHaveLength(0)
    expect(calls.map(call => call.payload)).toEqual([
      { translationX: 20, translationY: 10, velocityX: 0, velocityY: 0 },
      { translationX: 25, translationY: 15, velocityX: 0, velocityY: 0 },
    ])
  })

  it('a view removed for good lets go of its recognisers at commit; one moved in the same flush keeps them', () => {
    const { phone, host, root, viewOf, dispatch } = start()
    const gone = host.createElement('pressable', {})
    const moved = host.createElement('pressable', {})
    for (const node of [gone, moved]) {
      host.setEvents(node, { press: 'P' }, dispatch, {})
      host.insertBefore(root, node, undefined)
    }
    host.commit?.()
    const [goneTap, movedTap] = [viewOf(gone).recognizers[0]!, viewOf(moved).recognizers[0]!]
    host.remove(gone)
    host.remove(moved)
    host.insertBefore(root, moved, undefined)
    host.commit?.()
    expect(goneTap.disposed).toBe(true)
    expect(viewOf(gone).recognizers).toEqual([])
    expect(movedTap.disposed).toBe(false)
    expect(() => phone.tap(viewOf(moved))).not.toThrow()
  })

  it('a text field: typing dispatches changeText; value only reaches the field when it differs', () => {
    const { phone, host, root, viewOf, calls, dispatch } = start()
    const field = host.createElement('textInput', {})
    host.setEvents(field, { changeText: 'Changed' }, dispatch, {})
    host.setProp(field, 'placeholder', 'Search')
    host.setProp(field, 'value', '')
    host.insertBefore(root, field, undefined)
    host.commit?.()
    const native = viewOf(field)
    expect(native.placeholder).toBe('Search')
    native.type('ap')
    expect(calls).toEqual([{ event: 'changeText', payload: { text: 'ap' } }])
    const setTexts = () => phone.log.filter(line => line.includes('setText')).length
    const before = setTexts()
    host.setProp(field, 'value', 'ap')
    expect(setTexts()).toBe(before)
    host.setProp(field, 'value', '')
    expect(native.text).toBe('')
    // Taken off screen for good: the field stops listening.
    host.remove(field)
    host.commit?.()
    expect(native.textListeners.size).toBe(0)
  })
})
