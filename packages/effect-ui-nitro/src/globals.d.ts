// What Nitro UI's runtime (`nitro-ui-runtime/src/installGlobals.ts`) puts on
// the global object, and Node has too. Only the ones this package and
// the note index use. registerApp.ts references this file, so an app that
// imports the host gets these too.
declare function queueMicrotask(callback: () => void): void
declare function setTimeout(callback: () => void, ms?: number): number
declare function clearTimeout(id: number | undefined): void
declare function requestAnimationFrame(callback: (time: number) => void): number
declare function cancelAnimationFrame(id: number): void
declare const performance: { now(): number }
declare const console: { error(...data: Array<unknown>): void }
