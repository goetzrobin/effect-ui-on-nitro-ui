# How it works

`packages/effect-ui-nitro` draws Effect UI components with Nitro UI's native
views. React is not used: the package talks to Nitro UI's HybridObjects
directly. The playground app is `app/` (build steps in the root
README).

## What runs where

Nitro UI runs Hermes on the main thread, the thread UIKit draws on. There
is no second JavaScript thread and no bridge. A call such as
`label.text = "Hi"` goes straight into UIKit and returns.

| Part | Where it runs |
|---|---|
| Effect UI: Models, `update`, `view`, Commands, Subscriptions | JavaScript, main thread |
| The host (`NitroHost.ts`): makes and changes views | JavaScript, main thread, calling UIKit directly |
| Layout (`nitroLayout`) | C, main thread, called from the host once per draw |
| Gesture recognisers, list scrolling, cell reuse | UIKit, main thread |
| Note search (`nitro-note-index`) | Swift, background thread; results come back on the main thread |
| Sheets, menus, speech, files, camera (`nitro-system`) | UIKit and AVFoundation on the main thread; speech, file reads and photos finish on background threads and call back on the main thread |
| Fluid springs (`nitro-fluid`) | Core Animation, in the render server; JavaScript starts and stops them |
| Chat's scrolling, reply space and composer on the keyboard (`nitro-chat-scroll`) | Swift and UIKit on the main thread, with no JavaScript per frame; JavaScript gets throttled reports |

So any JavaScript that runs long blocks touches, scrolling and drawing. A
frame is 16.7 ms at 60 Hz and 8.3 ms at 120 Hz.

## The host

`NitroHost.ts` is an Effect UI `Renderer.Host`. It does what Nitro UI's
React host config (`NitroRendererHostConfig.ts`) does, without React:

- Each element is one native view, made when the renderer asks. `text` is a
  `Label`; the words inside it are joined into its `text`. `scrollView` is a
  `ScrollView` with a `ScrollViewContent` inside it, and children go in the
  content view.
- Insert and remove change the view tree and the layout tree in one call.
- `.layout(...)` and `.style(...)` go through Nitro UI's own prop setters,
  copied into `src/vendor/nitro-ui` (MIT), because Nitro UI only exports
  them from its React entry.
- At the end of each draw the host sets label text, calls `afterUpdate()`
  on changed views, gives recognisers to views whose handlers changed, and
  lays the screen out once.
- Events: `press` uses a tap recogniser. With `pressIn`, `pressOut` or
  `.pressedStyle(...)` it uses a long press recogniser with no delay, as
  Nitro UI's own example does, so it sees the finger come down. `pan` uses
  a pan recogniser. Handlers are read when a recogniser fires, so a redraw
  does not touch the recognisers.
- A view removed and not put back in the same draw lets go of its
  recognisers and listeners.
- Motion: the host sets `translateX`, `translateY` and `translateZ` itself.
  With `translationSpring: { duration, damping }` in the style, a change
  moves the view as a UIKit spring (`animateSpring`); without it the view
  jumps. A new move stops a running spring where it is. Leave the spring
  off while a finger drags, and set it for the move back.
- `.drag({ springBack })` lets the host's own pan recogniser move the view:
  one `setTranslation` per step, with no Message and no draw, and one
  `dragEnd` event (translation and velocity) when the finger lifts. This is
  still JavaScript on each step, as Nitro UI has no drag that stays on the
  native side, but it is the least work a step can be.
- `shader` makes `nitro-shader-view`'s view, or a plain stand-in when the
  app does not have it. Its props go straight to the view; a phase target
  is sent only when its `step` changes. See
  [SHADERS_AND_GAMES.md](SHADERS_AND_GAMES.md).

- `chatView` makes `nitro-chat-view`'s view: a whole chat screen drawn
  natively. Its `messages` go through the wire's `planChat`, so a reply
  that grows sends only its tail; the view's one event listener becomes
  the element's events. See [NATIVE_CHAT.md](NATIVE_CHAT.md).

- `longPress` uses UIKit's long press of half a second and fires once.
  A view that also listens for `pressIn` has a long press with no delay
  too, which takes the touch first; see `docs/CHAT.md`.
- A list's `anchor` (`{ id, alignment, turn }`) is Nitro UI's
  `setAnchorItemId`, sent after the snapshot that holds the row, and again
  only when it changes. The phone drops it when the list is dragged; a
  new `turn` sets it again.
- `natives.keyboard` reads the keyboard inset from the window's view
  controller and listens for its changes; `natives.openURL` opens a link
  through Nitro UI's `Linking`.

`natives.ts` makes the real views. Views come from
`nitro-ui-renderer/hybrids`; the list, the recognisers and Liquid Glass are
made with `NitroModules.getHybridClass`, the call Nitro UI's generated code
makes, because their exports load React.

## The native list

`h.list.rows({ items, key, row })` uses Nitro UI's `ListView`
(UICollectionView). Each cell on screen is its own small Effect UI tree,
mounted from `row` with `{ item, index }` as props. When the phone reuses a
cell for another item it calls the host's renderer callback and expects the
cell drawn before the call returns. The host calls `root.setProps(...)` on
that cell's tree and draws it at once.

Effect UI normally draws on a microtask after a change, which would be too
late. Each cell tree therefore gets its own executor, the queue Effect UI
puts its draws on, and the host empties that queue right after
`setProps`. Effect UI does not export its executor, so the host uses a
`Context.Reference` with the same key (`@effect/ui/internal/Executor`). This
depends on an Effect UI internal. `test/list.test.ts` fails if it stops
working.

An item's version goes up when the item for a key is a new object, so the
phone asks again only for rows that changed. A row's `$.emit(...)` reaches
the list's `rowEvent` handler.

Rows can differ in height. By default a cell is as tall as its content's
layout. With `height: item => number` in `rows(...)`, each item tells the
phone its height in the snapshot, and the cell is sized to it without
measuring text. The playground's feed does this: every part of a post has
a fixed height, and the test adds up the heights the row gave the layout
engine and checks them against what the list was told.

## Splitting work across frames

`FrameBudget` is an Effect service. `run({ items, compute, apply })`
computes items one at a time until the frame's budget (default 6 ms) is
used, then waits for the next frame with `requestAnimationFrame` and goes
on. Waiting on a microtask would not help: microtasks run before UIKit gets
the thread back.

- **progressive**: `apply` gets each chunk as soon as it is computed.
- **atomic**: chunks are kept aside and `apply` gets all of them after the
  last one. It is built on `Effect.acquireUseRelease`: the release step
  looks at the Exit and applies everything, or passes the partial work to
  `discard` if the fiber was interrupted.
- **none**: all at once, for comparison.

The fiber can be interrupted at each wait between chunks; the waiting frame
request is cancelled. A chunk itself is plain code and runs to its end. A
screen passes `mode` to `run`; the app sets the default with
`FrameBudget.layer(natives, { mode, budgetMs })`.

Drawing is work too. The playground's Frame budget screen draws only the
row count and the newest 50 rows, so its sizes (400, 5,000 and 50,000
rows, Light or Heavy) compare compute, not drawing. It shows the compute
time beside the late frames, and the same moving dot as the Search screen
(`playground/movingDot.ts`), so a freeze is visible without reading
numbers.

## Search on and off the main thread

The Search screen compares two `NoteSearch` layers: the native module,
which searches in Swift on a background thread, and
`NoteSearch.mainThread()`, which runs the same TypeScript rule
(`nitro-note-index/reference`) in JavaScript on the main thread, with the
same 40 ms wait and limit. The screen holds both in a `SearchEngines`
service and names the one it wants in each Command; it never branches on
how a search works. The one not in use is emptied, so the phone holds one
index. A dot that JavaScript moves on every frame (a Mount that calls
`setTranslation` directly, with no Message and no draw) and the frame meter
show the difference: at 200,000 notes the JS search stops the dot and the
Swift one does not.

## What each screen should show

The menu lists thirteen screens: Chat, Fluid, Breathing, Tracking and
System first, then Counter to Glass, then Shaders. Back, top left,
returns to it.

- **Counter.** A large number and Minus, Reset and Plus. Each press changes
  the number at once.
- **Typing.** A field, the text echoed under it, and a count such as
  `5 of 40 letters. 7 changes.` Typing past 40 letters cuts the field back
  to 40. Clear empties the field.
- **Native list.** A feed of 2,000 made-up posts from athletes and
  coaches. Each post has a round avatar with initials, the name, handle and
  time on one line, 1 to 6 lines of text, sometimes a grey image tile, and
  `Reply N`, `Repost N` and `Like N` under it, so rows have different
  heights. It should scroll as smoothly as any iPhone list, with no row
  cut off or overlapping the next. Tap Like: it reads `Liked N` with the
  count one higher, and only that row is drawn again; tap again to undo.
  Starting a scroll with your finger on Like should still scroll. The line
  at the top shows `Cell draws`, which goes up as you scroll (rows the
  phone asked for). Add 100 adds posts at the end.
- **Touch.** A pad that reads `Down` while your finger rests on it and `Up`
  after; the press count goes up when you lift on the pad, not when you
  slide off first. Below it, a switch and a black tile. Drag the tile: it
  follows your finger and springs back to the middle when you let go.
  - Direct (the default): the host moves the tile, with no Message per
    step. The line under the tile reads `Drags: N. Last let go at x, y`
    and changes only when you let go.
  - Through Effect UI: each step is a Message and a draw. The line reads
    `Tile at x, y. Pan steps: N` and changes as you drag. If the tile lags
    the finger here but not in Direct, the Message path is the cost.
- **Frame budget.** Pick Progressive, Atomic or No chunking, a size
  (400, 5,000 or 50,000 rows) and the work per row (Light, or Heavy, about
  three times as much), press Build, and watch the dot while it runs. The
  dot is moved by JavaScript on every frame, so when the main thread is
  busy it stops. The defaults are 5,000 rows, Heavy.
  - Progressive: rows appear a few at a time. The dot keeps moving and late
    frames stay at or near 0 while computing.
  - Atomic: no rows, then all at once. Stop before the end shows
    `Stopped. Nothing applied.`
  - No chunking: the dot stops and the screen freezes until all rows
    appear. Late frames go up.

  The line under the status reads `Rows: N. Compute: X ms. Late frames: L.
  Longest frame so far: W ms.` When the compute time is longer than one
  frame (16.7 ms, or 8.3 ms at 120 Hz), No chunking has to freeze. A fast
  Mac can fit 400 rows in one frame, so on the simulator No chunking can
  look best: use 50,000 Heavy there to see the freeze. On a phone 5,000
  Heavy is enough. Only the count and the newest 50 rows are drawn, so a
  big run costs little to draw.
- **Search.** Notes searched two ways, picked by the switch at the top:
  - Swift, off main (the default): each key press only sends the text; the
    search runs in Swift on a background thread.
  - JS, on main: the same search rule, the same 40 ms wait and the same 50
    results, run in JavaScript on the main thread.

  Pick 20,000 or 200,000 notes. Making the notes takes a moment, a few
  seconds for 200,000, and the screen is frozen while it happens in either
  mode. Under the choices, a dot moves back and forth on every frame, and a
  line reads `Late frames: N. Longest stall: X ms.` with a Reset button.
  Press Type for me to type `recovery plan for the next away game`, one
  letter every 100 ms; it clears the field a second after the last letter.
  Press it again to stop early. The line under the field reads
  `N matches. Searched in X ms, off the main thread.` or `on the main
  thread.`, whichever is true.

  What to try: pick 200,000, press Reset, then Type for me, once in each
  mode. In Swift mode the dot keeps moving and late frames stay at or near
  0. In JS mode at 200,000 each search holds the main thread, so the dot
  stops and jumps, late frames go up, the longest stall is about as long as
  the search time, and the letters come more slowly. At 20,000 the JS
  stalls are short and may be hard to see.
- **Glass.** A panel over black and white stripes that you can drag up and
  down. On iOS 26 and later it is Liquid Glass and the line below says
  `Liquid Glass is on.`; elsewhere it is a plain view and says so. The
  button switches between regular and clear glass.
- **Shaders**, **Breathing** and **Tracking**: see
  [SHADERS_AND_GAMES.md](SHADERS_AND_GAMES.md#what-each-screen-should-show).
- **System.** One row each, with its result as a line of text. Details in
  [SYSTEM.md](SYSTEM.md).
  - Sheet: Open sheet shows a sheet with a grabber, 260 points tall; drag
    it to half and full height. Add one counts in the sheet and in the row
    behind it. Close, or a swipe down, closes it, and the row reads
    `Closed with its button.` or `Swiped away.`, then `Opened N times.
    Added N.`
  - Context menu: long-press the card for Copy, Share and a red Delete.
    The row reads `Picked Delete.`
  - Speech to text: Listen asks for the microphone, then the words appear
    as you speak; Stop ends it and the final text stays. A refusal reads
    `The microphone is denied.`
  - Document: Pick a file opens the system picker (PDF, image, text). The
    row reads `Plan.pdf, 1.5 KB, application/pdf.`; Read it adds how many
    base64 characters the file is.
  - Camera: a live preview, Allow camera, then Take photo shows the
    photo's file name and size, such as `3024 by 4032.` The button beside it flips between
    Back and Front. On the simulator the box and the row both say there is
    no camera.
- **Fluid.** Three buttons pick a demo; one line at the bottom says what
  the last release did. See [FLUID.md](FLUID.md).
  - Cards: a card reading `Spring` on top of a grey one. Flick it sideways
    and the line reads `Let go at 1,500 pt/s, would land at 809: thrown
    right`; it flies off, the grey card grows, and `Flick` comes up next.
    Let it go gently and it springs back (`back to the stack`). Grab it
    while it flies: `Caught in flight. It stopped under the finger.`
  - Flip: a card reading `Front`. Drag sideways and it turns; let go fast
    enough and it lands on `Back` (`flips over`), else it turns back. A tap
    flips it.
  - Sheet: a panel at the bottom reading `Resting: low`. Flick it up or
    down; it rests at low, middle or full, whichever is nearest where the
    flick would land. Past either end it follows the finger less and less.
- **Chat.** A conversation in the native list and a glass composer over
  the keyboard. Send a question: it shows at once, the thinking bar
  (the shader view, with the word `Thinking`; three fading dots in an
  app without it) shows, then the reply streams in word by word as markdown (a heading,
  bold, a numbered list with a nested list, a quote, inline code, a
  link). Send turns into Stop while it comes; Stop ends the reply and the
  line under it says `Stopped.` Your sent message slides to the top and
  the reply fills the space under it; nothing moves while it streams.
  Scroll up: Latest appears. Drag the list down to pull the keyboard
  away. Long-press a message: a menu with Select (a border) and Reply
  (quotes it into the field); without nitro-system, holding it half a
  second selects it. Mic fills the field as you speak,
  and `+` attaches a file shown as a chip, `Plan.pdf, 1.5 KB`; the sent
  message ends with `Attached: Plan.pdf (1.5 KB)` and the reply starts
  `I have your file Plan.pdf.` The details are in [CHAT.md](CHAT.md).

## Tests

`src/testing` has a fake phone: fake views, labels, fields, scroll views, a
list that asks for cells after the JavaScript turn and reuses them by
position, recognisers, a frame clock, and a fake layout engine. It records
every native call. All tests run in Node:

```sh
bun run test        # every package, from the repository root
bun run typecheck
```

The tests in `packages/effect-ui-nitro` cover the host's operations, components on the fake phone, the list,
FrameBudget, the shader element, the tracking game's rules, sheets,
context menus, the camera view, fluid motion, the Chat screen's markdown
parser and RPC, Chat's links to the shader view, speech, files and the
context menu, the `chatView` element and the Native chat screen, and every playground screen (Search runs on the note
index's fake, System on nitro-system's fakes, Fluid on nitro-fluid's).
More in the other packages: 50 in `nitro-note-index`, 41 in
`nitro-fluid` (the motion math, the fake and the Effect service), 19 in
`nitro-chat-scroll` (the scroll math, the Effect service and the fake),
12 in `nitro-system`, 5 in `nitro-shader-view` and 48 in `nitro-chat-view`
(the message wire, and that its Swift and Kotlin read the same keys). The tests were written before the code, or checked by putting a
defect in the code on purpose and watching them go red.

In the app, `bun run bundle` builds the iOS bundle on Linux and
`bun run smoke` runs that bundle in Node against the fake phone.

## Not checked on a phone

The playground has run on the iOS simulator, not yet on a phone. These
questions were open before the simulator runs, roughly in order of risk.
The ones about timing and touch need a phone to settle:

- Whether the no-delay long press on rows lets a scroll view or the list
  start scrolling when the finger moves.
- Whether cells are sized right. Cells are laid out the way Nitro UI's own
  list does it (`NLSolve` with no width or height); a cell's width comes
  from the native side. The feed gives each row a fixed height; whether a
  15 point label with a 20 point line height really draws 20 points per
  line, and whether a long name or a short line wraps on a narrow phone,
  was not checked.
- Whether a cell tree drawn inside the renderer callback is ready in time
  during fast scrolls, and how long a row takes in Hermes.
- Real frame times for the three FrameBudget modes. The 6 ms budget and
  the per-row work were not measured on a phone; Heavy is about three
  times Light in Node, which may differ in Hermes.
- Label sizing after text changes. The host relies on Nitro UI's labels to
  measure themselves, as the React host does.
- Text fields inside the layout: the host lays out again when a field says
  its size changed, but this was only checked with the fake.
- Liquid Glass, and `glassSupported` on iOS 26.
- The shader view: none of its native code has been compiled. See
  [SHADERS_AND_GAMES.md](SHADERS_AND_GAMES.md#what-needs-a-device).
- The Fluid module: none of its Swift or Kotlin was compiled. See
  [FLUID.md](FLUID.md#needs-a-mac-or-a-device).
- nitro-system (sheets, context menus, speech, documents, camera): none
  of its Swift or Kotlin was compiled. See
  [SYSTEM.md](SYSTEM.md#not-verified).
- Chat on a phone: the scroll module (none of its Swift was compiled),
  the keyboard, streaming, and the context menu on a row inside a list
  cell. See
  [CHAT.md](CHAT.md#what-still-needs-a-device).
- The playground uses a fixed 54 point top inset instead of the safe area.
- Android was not built.
