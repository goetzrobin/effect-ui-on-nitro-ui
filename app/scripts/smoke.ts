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
import { type FakeChatView, type FakeView, makeFakePhone } from 'effect-ui-nitro/testing/FakeNitro.ts'
import { FakeChatScroll } from 'nitro-chat-scroll/testing'

// Nitro UI's runtime replaces these globals, `console` and `process` too. Keep Node's own.
const bundlePath = resolve(process.argv[2] ?? '.nitro/check/main.js')
const node = { setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, console, process, performance }
installFakeLayout()
const phone = makeFakePhone({ glass: false, queueMicrotask: run => node.queueMicrotask(run) })
// The scroll module's fake: the bundle's Chat attaches the list and the dock to it.
const chatScroll = new FakeChatScroll()
const logged: Array<string> = []
let registerRoot: ((scene: unknown) => unknown) | undefined
let controllers = 0
/** The views of the sheets the app has presented and not dismissed. */
const sheets = new Set<FakeView>()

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
  // The first controller is the window's; later ones are sheets, each with a view of its own.
  'renderer.ViewController': madeBy(() => ({
    view: controllers++ === 0 ? phone.root : phone.createView(),
    addOnSizeChangedListener: () => ({ remove: () => {} }),
    get keyboardInset() {
      return phone.keyboard.inset
    },
    addOnKeyboardInsetChangedListener: (listener: (inset: number) => void) => phone.keyboard.onInsetChanged(listener),
  })),
  'renderer.Window': madeBy(() => ({})),
  'shader.ShaderView': Object.assign(
    madeBy(() => phone.createShaderView()!),
    { isGpu: true },
  ),
  'system.SheetPresenter': madeBy(() => ({
    present: (controller: { view: FakeView }) => void sheets.add(controller.view),
    update: () => {},
    dismiss: (controller: { view: FakeView }) => void sheets.delete(controller.view),
  })),
  'system.ContextMenu': madeBy(() => ({
    attach: (view: FakeView, actions: Array<any>, onSelect: (id: string) => void) => phone.attachContextMenu(view, actions, onSelect),
  })),
  'system.CameraView': madeBy(() => phone.createCameraView()!),
  'chat.ChatView': madeBy(() => phone.createChatView()!),
  'system.Camera': madeBy(() => ({ isAvailable: false, requestPermission: () => Promise.resolve('denied') })),
  'system.SpeechRecognizer': madeBy(() => ({
    isAvailable: true,
    requestPermission: () => Promise.resolve('granted'),
    start: (_: unknown, onResult: (result: { text: string; isFinal: boolean }) => void) => {
      node.setTimeout(() => onResult({ text: 'hello', isFinal: false }), 10)
      node.setTimeout(() => onResult({ text: 'Hello there.', isFinal: true }), 20)
    },
    stop: () => {},
    cancel: () => {},
  })),
  'system.DocumentPicker': madeBy(() => ({
    pick: () => Promise.resolve([{ name: 'Plan.pdf', size: 1536, type: 'application/pdf', uri: 'file:///tmp/Plan.pdf' }]),
    readBase64: () => Promise.resolve('A'.repeat(2048)),
    readBytes: () => Promise.resolve(new ArrayBuffer(1536)),
  })),
  'fluid.Fluid': madeBy(() => phone.fluid),
  'chatscroll.ChatScroll': madeBy(() => chatScroll),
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
  check('the menu is drawn', ['Breathing library', 'Dot sphere', 'Flower breathing', 'Mood map', 'Counter', 'Typing', 'Native list', 'Touch', 'Frame budget', 'Search', 'Glass', 'Shaders', 'Breathing', 'Tracking', 'System', 'Fluid', 'Chat', 'Native chat'].every(title => screen().includes(title)))
  await press('Counter')
  check('Counter opens', screen().includes('0') && screen().includes('Plus'))
  await press('Plus')
  await press('Plus')
  check('two presses on Plus show 2', screen().includes('2'))
  await press('Back')
  await press('Typing')
  phone.views.find(view => view.kind === 'TextInput' && hasRoot(view))?.type('Hello')
  await wait(50)
  check('typing counts the letters', screen().some(text => text.startsWith('5 of 40 letters.')))
  await press('Back')
  await press('Touch')
  await press('Direct')
  check('touch offers both ways to drag', screen().includes('Through Effect UI') && screen().includes('Direct'))
  await press('Back')
  await press('Glass')
  check('glass says when there is no Liquid Glass', screen().includes('No Liquid Glass here: this is a plain view.'))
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
  await press('Fluid')
  const card = labelWith('Spring')?.parent
  check('Fluid shows the top card', card !== undefined)
  if (card !== undefined) {
    phone.pan(card, 'began', { x: 0, y: 0 })
    phone.pan(card, 'changed', { x: 50, y: 0 })
    phone.pan(card, 'ended', { x: 60, y: 0 }, { x: 1500, y: 0 })
    check('a flick throws the card', screen().some(text => text.includes('thrown right')) || (await waitFor(() => screen().some(text => text.includes('thrown right')), 500)))
    check('the next card takes its place once the throw settles', await waitFor(() => labelWith('Flick')?.parent?.recognizers.length === 1, 2000))
  }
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
  await press('Breathing library')
  const previews = () => phone.views.filter(view => view.kind === 'ShaderView' && hasRoot(view))
  check(
    'the library shows four idle dot forms',
    previews().length === 4 && previews().every(view => view.idle) && previews().map(view => view.shader).join() === 'bloom,cube,sphere,sphere',
  )
  await press('Box breathing')
  check('a library card opens its session, a cube', previews().length === 1 && previews()[0]!.shader === 'cube' && !previews()[0]!.idle)
  await press('All patterns')
  check('back to the cards', previews().length === 4)
  await press('Back')
  await press('Dot sphere')
  await press('Start')
  const sphere = previews()[0]
  check('dot sphere breathes on the sphere shader', sphere?.shader === 'sphere' && sphere.phaseTargets.some(each => each.target === 1))
  await press('Stop')
  await press('Back')
  await press('Flower breathing')
  await press('Start')
  const bloom = previews()[0]
  check('flower breathing starts with Inhale on the bloom', screen().includes('Inhale') && bloom?.shader === 'bloom' && bloom.phaseTargets.some(each => each.target === 0.35))
  check('flower breathing draws the nose cue with nitro-fluid', (phone.fluid?.shapes.length ?? 0) > 0)
  await press('Stop')
  await press('Back')
  await press('Mood map')
  const shapesBefore = phone.fluid?.shapes.length ?? 0
  await press('Calm')
  const calm = labelWith('Calm')?.parent
  const pill = labelWith('Quiet inside; nothing is pulling at you.')?.parent?.parent
  check('mood map, a tapped bubble morphs into its shape', await waitFor(() => (phone.fluid?.shapes.slice(shapesBefore) ?? []).some(each => each.view === calm)))
  check('mood map, the pill comes up once the field settles', await waitFor(() => pill?.translation.y === 0, 3000))
  await press('Back')
  await press('Tracking')
  await press('Start')
  check('tracking starts with the cue', screen().includes('Watch the 3 marked dots.'))
  check('tracking moves the dots', await waitFor(() => screen().includes('Keep your eyes on them.'), 4000))
  const dot = phone.views.find(view => view.kind === 'View' && view.translation.x > 0 && hasRoot(view))
  const before = dot === undefined ? undefined : { ...dot.translation }
  await wait(300)
  check('a dot moves', before !== undefined && (dot!.translation.x !== before.x || dot!.translation.y !== before.y))
  await press('Back')
  await press('System')
  check('system opens', screen().includes('Closed. Opened 0 times. Added 0.'))
  await press('Open sheet')
  const [sheet] = [...sheets]
  check('system, the sheet is presented with its subtree in it', sheet !== undefined && sheet.allText().includes('Added 0.'))
  const menuCard = phone.views.find(view => view.menu !== undefined && hasRoot(view))
  menuCard?.menu?.onSelect('delete')
  await wait(50)
  check('system, the context menu pick comes back', screen().includes('Picked Delete.'))
  await press('Listen')
  check('system, speech fills the transcript', await waitFor(() => screen().includes('Hello there.')))
  await press('Pick a file')
  check('system, the picked file shows', await waitFor(() => screen().includes('Plan.pdf, 1.5 KB, application/pdf.')))
  await press('Read it')
  check('system, it reads as base64', await waitFor(() => screen().includes('Plan.pdf, 1.5 KB, read as 2048 base64 characters.')))
  check('system, no camera is said', screen().includes('No camera here. The simulator has none.'))
  await press('Back')
  check('system, leaving dismisses the sheet', sheets.size === 0)
  await press('Chat')
  check('chat opens with an empty conversation', await waitFor(() => screen().includes('Ask about training, recovery or the week ahead.')))
  const field = phone.views.find(view => view.kind === 'TextInput' && hasRoot(view))
  field?.type('How do I recover?')
  await wait(50)
  await press('Send')
  // A list's rows live in its cells, which the fake keeps beside the list.
  const rows = () =>
    phone.views.filter(view => view.kind === 'ListView' && hasRoot(view)).flatMap(list => list.visibleCells().flatMap(cell => cell.allText()))
  check('chat shows the message at once', await waitFor(() => rows().includes('How do I recover?')))
  check('chat hands its list and dock to the scroll module', chatScroll.isAttached && chatScroll.dock !== undefined)
  chatScroll.layout()
  check('chat pins the sent message to the top', chatScroll.pinned?.id === 'user-0' && chatScroll.scrolls.some(each => each.why === 'pin' && each.animated))
  check('chat offers Stop while the reply comes', screen().includes('Stop'))
  check('chat thinks with the shader indicator', rows().includes('Thinking'))
  check(
    'chat streams the reply as markdown',
    await waitFor(() => rows().includes('A recovery day') && rows().join('').includes('Rest is part of training, not a break from it.'), 10_000),
  )
  check('chat ends the reply', await waitFor(() => screen().includes('Send'), 10_000))
  await press('Mic')
  check('chat, Mic fills the field with what was heard', await waitFor(() => field?.text === 'Hello there.'))
  await press('+')
  check('chat, the picked file shows as a chip', await waitFor(() => screen().includes('Plan.pdf, 1.5 KB')))
  await press('Send')
  check('chat, the message carries the file', await waitFor(() => rows().includes('Hello there.\n\nAttached: Plan.pdf (1.5 KB)')))
  check('chat, the reply names the file', await waitFor(() => rows().join('').includes('I have your file Plan.pdf.'), 10_000))
  check('chat ends the second reply', await waitFor(() => screen().includes('Send'), 10_000))
  const message = phone.views.find(view => view.menu?.actions.some(action => action.id === 'reply') === true)
  message?.menu?.onSelect('reply')
  await wait(50)
  check('chat, Reply in the context menu quotes the message', field?.text.startsWith('> ') === true)
  await press('Back')
  await press('Native chat')
  // One native view draws the whole screen; the fake keeps the messages it would show.
  const chat = phone.views.find(view => view.kind === 'ChatView' && hasRoot(view)) as FakeChatView | undefined
  const said = () => (chat?.shown ?? []).map(each => each.blocks.map(block => ('runs' in block ? block.runs.map(run => run.t).join('') : '')).join('\n'))
  check('native chat opens with the same conversation as Chat', await waitFor(() => said().includes('How do I recover?')))
  chat?.typeText('Plan my week')
  await wait(50)
  chat?.pressSend()
  check('native chat shows the message and clears the composer', await waitFor(() => said().includes('Plan my week')) && chat?.composerText === '')
  check('native chat offers Stop while the reply comes', await waitFor(() => chat?.isStreaming === true))
  check('native chat ends the reply', await waitFor(() => chat?.isStreaming === false, 10_000))
  check(
    'native chat sent the reply as tails, not the whole list each time',
    (chat?.calls.filter(call => call.op === 'appendToMessage').length ?? 0) > 0 && (chat?.calls.filter(call => call.op === 'setMessages').length ?? 99) <= 4,
  )
  check('native chat pinned the sent message without showing the latest button', chat?.scroll.pinnedId !== undefined && chat.scroll.latestShown === false)
  const lastReply = () => (chat?.shown ?? []).findLast(each => each.role === 'assistant')
  const replied = lastReply()?.id ?? ''
  chat?.messageAction(replied, 'good')
  check('native chat, Good is recorded and drawn on the reply', await waitFor(() => lastReply()?.fb === 'good'))
  chat?.messageAction(replied, 'retry')
  check('native chat, Retry writes a new reply in place of the old', await waitFor(() => lastReply()?.id !== replied && lastReply()?.status === 'done' && chat?.isStreaming === false, 10_000))
  check('native chat, the old reply is gone', !(chat?.shown ?? []).some(each => each.id === replied))
  const asked = (chat?.shown ?? []).findLast(each => each.role === 'user')
  chat?.messageAction(asked?.id ?? '', 'edit')
  check('native chat, Edit puts the message back in the composer', await waitFor(() => chat?.composerText === 'Plan my week'))
  chat?.askAbout(lastReply()?.id ?? '', 'easy run')
  check('native chat, Ask Sam about this quotes the selection', await waitFor(() => chat?.composerText.startsWith('> easy run\n\n') === true))
  chat?.pickPhotos([{ name: 'IMG_7.heic', size: 2_400_000, width: 4032, height: 3024 }])
  check('native chat, a picked photo waits over the composer', await waitFor(() => chat?.composerAttachments.map(each => each.name).join() === 'IMG_7.heic'))
  chat?.pressAttachFiles()
  check('native chat, Files adds the picked document', await waitFor(() => chat?.composerAttachments.length === 2))
  chat?.typeText('See these')
  await wait(50)
  chat?.pressSend()
  const withFiles = () => (chat?.shown ?? []).find(each => each.role === 'user' && (each.att?.length ?? 0) === 2)
  check('native chat, the message carries the photo and the file', await waitFor(() => withFiles() !== undefined && chat?.composerAttachments.length === 0))
  check(
    'native chat, the reply names both files',
    await waitFor(() => said().some(text => text.startsWith('I have your file IMG_7.heic and ')), 10_000),
  )
  check('native chat ends the reply to the files', await waitFor(() => chat?.isStreaming === false, 10_000))
  const errors = logged.filter(line => line.startsWith('error') || line.startsWith('warn'))
  check(`no errors or warnings logged${errors.length > 0 ? `: ${errors.join(' | ')}` : ''}`, errors.length === 0)
} catch (error) {
  check(`the bundle ran: ${error instanceof Error ? error.stack : String(error)}`, false)
} finally {
  node.clearInterval(frames)
  // Let the process end: the app's fibers keep timers.
  node.setTimeout(() => node.process.exit(), 50)
}
