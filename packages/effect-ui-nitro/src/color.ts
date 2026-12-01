/**
 * Colours as native views take them: one 0xRRGGBBAA number.
 *
 * This takes the number itself, a hex string (`#rgb`, `#rrggbb`,
 * `#rrggbbaa`) or one of a few names. Nitro UI's own `processColor` reads
 * every CSS colour; it is only exported from its React entry, and a short
 * list is enough here.
 */

/** A 0xRRGGBBAA number, a hex string, or `white`, `black`, `transparent`. */
export type ColorValue = number | string

const names: Readonly<Record<string, number>> = {
  transparent: 0x00000000,
  white: 0xffffffff,
  black: 0x000000ff
}

const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i

/** The 0xRRGGBBAA number for `color`. Throws for anything it can't read. */
export const processColor = (color: ColorValue): number => {
  if (typeof color === "number") {
    if (color >>> 0 === color) return color
    throw new Error(`Invalid colour ${color}: use a whole number from 0 to 0xffffffff.`)
  }
  const named = names[color]
  if (named !== undefined) return named
  const match = hex.exec(color)
  if (match === null) {
    throw new Error(`Invalid colour "${color}": use a number, #rgb, #rrggbb, #rrggbbaa, white, black or transparent.`)
  }
  let digits = match[1]!
  if (digits.length === 3) digits = digits[0]! + digits[0] + digits[1] + digits[1] + digits[2] + digits[2]
  if (digits.length === 6) digits += "ff"
  return Number.parseInt(digits, 16) >>> 0
}
