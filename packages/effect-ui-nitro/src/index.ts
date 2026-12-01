/**
 * Effect UI programs on Nitro UI's native views, with no React.
 *
 * `registerApp` (from `effect-ui-nitro/registerApp`) is the app's entry; it
 * loads Nitro UI's runtime, so it is not exported here, and tests can load
 * this file in Node.
 */
export * as Nitro from './Nitro.ts'
export * as NitroHost from './NitroHost.ts'
export { FrameBudget, type FrameClock, type Mode as FrameMode, type Report as FrameReport, modes as frameModes } from './FrameBudget.ts'
export type { Natives } from './nitro/types.ts'
export { processColor, type ColorValue } from './color.ts'
