/**
 * The playground's look: black on white, grey for secondary words, one
 * hairline grey for lines. Nothing else. The screens are there to answer
 * questions about the host.
 */
import type * as Nitro from '../src/Nitro.ts'

export const INK = '#111111'
export const DIM = '#6b6b6b'
export const LINE = '#e2e2e2'
export const PAPER = '#ffffff'
export const WASH = '#f4f4f4'
/** Links, in the chat's text. A plain blue, the one colour besides grey. */
export const LINK = '#1d5fd0'

/**
 * Quiet tints for breathing, one per kind of phase: sea green to breathe
 * in, ochre for the second breath in, slate blue to breathe out.
 */
export const SEA = '#4f7a74'
export const OCHRE = '#a87a3d'
export const SLATE = '#3f6690'

export const page: Nitro.Layout = { flex: 1 }
export const pad: Nitro.Layout = { padding: 16, gap: 12 }

export const title: Nitro.TextLook = { fontSize: 28, fontWeight: 'bold', color: INK }
export const label: Nitro.TextLook = { fontSize: 16, color: INK }
export const small: Nitro.TextLook = { fontSize: 13, color: DIM }
export const big: Nitro.TextLook = { fontSize: 56, fontWeight: 'semibold', color: INK }

const buttonLayout: Nitro.Layout = { paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center' }
const buttonLook: Nitro.Look = { background: PAPER, borderColor: INK, cornerRadius: 8, cornerCurve: 'continuous' }
const buttonBorder: Nitro.Layout = { borderWidth: 1 }
const pressed: Nitro.Look = { background: WASH }

/** A plain button: a bordered box with a word in it. `isOn` fills it black. */
export const button = <Msg>(h: Nitro.H<Msg>, id: string, text: string, message: Msg, isOn = false) =>
  h.pressable
    .testId(id)
    .layout({ ...buttonLayout, ...buttonBorder })
    .style(isOn ? { ...buttonLook, background: INK } : buttonLook)
    .pressedStyle(isOn ? { opacity: 0.7 } : pressed)
    .on('press', message)
    .children(h.text.style({ fontSize: 15, fontWeight: 'medium', color: isOn ? PAPER : INK }).children(text))


/** 20000 as "20,000". Written out, since Hermes may have no Intl. */
export const thousands = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** A thin line across the screen. */
export const rule = <Msg>(h: Nitro.H<Msg>) => h.view.layout({ height: 1 }).style({ background: LINE })
