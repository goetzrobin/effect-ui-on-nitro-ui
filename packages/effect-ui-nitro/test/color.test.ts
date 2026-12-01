import { describe, expect, it } from 'vitest'
import { processColor } from '../src/color.ts'

describe('processColor', () => {
  it('keeps a 0xRRGGBBAA number', () => {
    expect(processColor(0x112233ff)).toBe(0x112233ff)
  })
  it('reads #rgb, #rrggbb and #rrggbbaa', () => {
    expect(processColor('#fff')).toBe(0xffffffff)
    expect(processColor('#102030')).toBe(0x102030ff)
    expect(processColor('#10203040')).toBe(0x10203040)
  })
  it('reads the names the playground uses', () => {
    expect(processColor('transparent')).toBe(0)
    expect(processColor('white')).toBe(0xffffffff)
    expect(processColor('black')).toBe(0x000000ff)
  })
  it('refuses anything else, by name', () => {
    expect(() => processColor('rebeccapurple')).toThrow(/rebeccapurple/)
    expect(() => processColor(-1)).toThrow()
    expect(() => processColor('#12')).toThrow()
  })
})
