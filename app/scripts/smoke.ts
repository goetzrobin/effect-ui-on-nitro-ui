// Runs the app's real bundle in Node, with Nitro's native side replaced by
// the fake phone from packages/effect-ui-nitro. It checks the wiring a unit
// test cannot: the bundle loads, Nitro UI's runtime installs its globals,
// registerApp gets a window, and the menu, a press and a draw all work.
//
//   bun run bundle && bun run smoke
//
// It says nothing about UIKit, Hermes or real timing. See the README.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'

// The two files, not the `testing` index: the index loads the host, which needs the fake layout first.
import { installFakeLayout } from 'effect-ui-nitro/testing/FakeLayout.ts'
import { type FakeView, makeFakePhone } from 'effect-ui-nitro/testing/FakeNitro.ts'

// Nitro UI's runtime replaces these globals, `console` and `process` too. Keep Node's own.
const bundlePath = resolve(process.argv[2] ?? '.nitro/check/main.js')
const node = { setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, console, process, performance }
installFakeLayout()
const phone = makeFakePhone({ glass: false, queueMicrotask: run => node.queueMicrotask(run) })
const logged: Array<string> = []
let registerRoot: ((scene: unknown) => unknown) | undefined

/** A class whose `new` hands back `make()`'s object, as a HybridObject constructor hands back a native object. */
const madeBy = (make: (...args: Array<any>) => object) =>
  function Made(...args: Array<any>) {
    return make(...args)
  } as unknown as new (...args: Array<any>) => object

/** Anything the app touches but this check does not care about. */
const inert = (): unknown =>
  new Proxy(function () {}, {
    get: (_, name) => (name === 'then' ? undefined : inert()),
    apply: () => undefined,
    construct: () => inert() as object,
  })

const classes: Record<string, unknown> = {
  HybridObject: class {},
  'core.Performance': madeBy(() => ({ now: () => node.performance.now(), timeOrigin: node.performance.timeOrigin })),
  'core.Timers': madeBy(() => ({
    setTimeout: (run: () => void, ms?: number) => node.setTimeout(run, ms ?? 0),
    clearTimeout: (id: any) => node.clearTimeout(id),
    setInterval: (run: () => void, ms?: number) => node.setInterval(run, ms ?? 0),
    clearInterval: (id: any) => node.clearInterval(id),
  })),
  'core.AnimationFrameScheduler': madeBy(() => ({
    requestAnimationFrame: (run: (time: number) => void) => phone.requestAnimationFrame(run),
    cancelAnimationFrame: (id: number) => phone.cancelAnimationFrame(id),
  })),
  'core.Logger': {
    info: (message: string) => logged.push(`info ${message}`),
    debug: (message: string) => logged.push(`debug ${message}`),
    warn: (message: string) => logged.push(`warn ${message}`),
    error: (message: string) => logged.push(`error ${message}`),
  },
  'renderer.Application': {
    supportsShadows: true,
    createView: () => phone.createView(),
    createTextInput: (multiline: boolean) => phone.createTextInput(multiline),
    registerRoot: (callback: (scene: unknown) => unknown) => {
      registerRoot = callback
    },
  },
  'renderer.Label': madeBy(() => phone.createLabel()),
  'renderer.ScrollView': madeBy(() => phone.createScrollView()),
  'renderer.ScrollViewContent': madeBy(() => phone.createScrollViewContent()),
  'renderer.ListView': madeBy(queue => phone.createListView(queue)),
  'renderer.TapGestureRecognizer': madeBy(() => phone.createTap()),
  'renderer.LongPressGestureRecognizer': madeBy(() => phone.createLongPress()),
  'renderer.PanGestureRecognizer': madeBy(() => phone.createPan()),
  'renderer.ViewController': madeBy(() => ({ view: phone.root, addOnSizeChangedListener: () => ({ remove: () => {} }) })),
  'renderer.Window': madeBy(() => ({})),
  'shader.ShaderView': Object.assign(
    madeBy(() => phone.createShaderView()!),
    { isGpu: true },
  ),
  'noteindex.NoteIndex': madeBy(() => ({
    setNotes: () => Promise.resolve(),
    setQuery: () => {},
    addResultsListener: () => ({ remove: () => {} }),
    dispose: () => {},
  })),
}

Object.assign(globalThis, {
  HermesInternal: { enqueueJob: (run: () => void) => node.queueMicrotask(run) },
  __DEV__: true,
  NitroModulesProxy: {
    version: '1.0.0-alpha.nightly.137.gd4793c40b8b8',
    getHybridClass: (name: string) => classes[name] ?? inert(),
    hasHybridClass: (name: string) => name in classes,
    isHybridObject: () => false,
  },
})

const wait = (ms: number) => new Promise<void>(done => node.setTimeout(done, ms))
const frames = node.setInterval(() => phone.frame(16), 16)
const labelWith = (text: string): FakeView | undefined =>
  phone.views.find(view => view.kind === 'Label' && view.text === text && hasRoot(view))
const hasRoot = (view: FakeView): boolean => {
  let at: FakeView | undefined = view
  while (at !== undefined && at !== phone.root) at = at.parent
  return at === phone.root
}
const press = async (text: string) => {
  const label = labelWith(text)
  if (label === undefined) throw new Error(`Nothing on screen says ${text}`)
  let target: FakeView | undefined = label
  while (target !== undefined && target.recognizers.length === 0) target = target.parent
  if (target === undefined) throw new Error(`${text} cannot be pressed`)
  if (target.recognizers.some(each => each.kind === 'Tap')) phone.tap(target)
  else {
    phone.touch(target, 'down')
    phone.touch(target, 'up')
  }
  await wait(50)
}
/** Waits until `ready` holds, for at most `ms`. Building notes and indexes takes real time. */
const waitFor = async (ready: () => boolean, ms = 3000) => {
  for (let waited = 0; waited < ms && !ready(); waited += 25) await wait(25)
  return ready()
}
const check = (what: string, ok: boolean) => {
  node.console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) node.process.exitCode = 1
}

try {
  vm.runInThisContext(readFileSync(bundlePath, 'utf8'), { filename: bundlePath })
  check('the bundle ran and registered a root', registerRoot !== undefined)
  registerRoot?.({})
  await wait(200)
  const screen = () => phone.root.allText()
  check('the menu is drawn', ['Counter', 'Typing', 'Native list', 'Touch', 'Frame budget', 'Search', 'Glass', 'Shaders', 'Breathing', 'Tracking'].every(title => screen().includes(title)))
  await press('Counter')
  check('Counter opens', screen().includes('0') && screen().includes('Plus'))
  await press('Plus')
  await press('Plus')
  check('two presses on Plus show 2', screen().includes('2'))
  await press('Back')
  await press('Native list')
  await wait(100)
  check('the native list draws its first posts', phone.views.some(view => view.kind === 'Label' && /^Like \d+$/.test(view.text ?? '')))
  await press('Back')
  await press('Frame budget')
  await press('No chunking')
  await press('400')
  await press('Light')
  await press('Build 400 rows')
  await wait(100)
  check('frame budget, no chunking, builds 400 rows', screen().some(text => text.startsWith('Rows: 400.')))
  await press('Back')
  await press('Search')
  check('search loads its notes', await waitFor(() => screen().includes('20000 notes loaded.')))
  await press('JS, on main')
  await waitFor(() => screen().includes('20000 notes loaded.'))
  await press('Type for me')
  check(
    'search, JS on main, answers what Type for me typed',
    await waitFor(() => screen().some(text => / matches\. Searched in [\d.]+ ms, on the main thread\.$/.test(text))),
  )
  await press('Stop typing')
  await press('Back')
  await press('Shaders')
  check(
    'shaders shows a thinking shader',
    phone.views.some(view => view.kind === 'ShaderView' && view.shader === 'thinking' && hasRoot(view)),
  )
  await press('Back')
  await press('Breathing')
  await press('Start')
  check('breathing starts with Breathe in', screen().includes('Breathe in'))
  const orb = phone.views.find(view => view.kind === 'ShaderView' && hasRoot(view))
  check('the orb is a shader view with a phase target', orb !== undefined && orb.phaseTargets.some(each => each.target === 1))
  await press('Stop')
  await press('Back')
  await press('Tracking')
  await press('Start')
  check('tracking starts with the cue', screen().includes('Watch the 3 marked dots.'))
  check('tracking moves the dots', await waitFor(() => screen().includes('Keep your eyes on them.'), 4000))
  const dot = phone.views.find(view => view.kind === 'View' && view.translation.x > 0 && hasRoot(view))
  const before = dot === undefined ? undefined : { ...dot.translation }
  await wait(300)
  check('a dot moves', before !== undefined && (dot!.translation.x !== before.x || dot!.translation.y !== before.y))
  const errors = logged.filter(line => line.startsWith('error') || line.startsWith('warn'))
  check(`no errors or warnings logged${errors.length > 0 ? `: ${errors.join(' | ')}` : ''}`, errors.length === 0)
} catch (error) {
  check(`the bundle ran: ${error instanceof Error ? error.stack : String(error)}`, false)
} finally {
  node.clearInterval(frames)
  // Let the process end: the app's fibers keep timers.
  node.setTimeout(() => node.process.exit(), 50)
}
