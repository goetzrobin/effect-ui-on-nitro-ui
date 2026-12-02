# Effect UI on Nitro UI

This repository runs [Effect UI](https://github.com/Effect-TS/ui) programs on
an iPhone, drawing real UIKit views through
[Nitro UI](https://github.com/margelo/nitro-ui). It uses no React.

It is a demo and a set of experiments. The aim is to show what happens when
JavaScript drives native views from the main thread, which problems that
creates, and how far Effect helps with them. Each problem has a screen in the
playground app where you can see it for yourself.

- [The idea](#the-idea)
- [The layers](#the-layers)
- [What happens on a tap](#what-happens-on-a-tap)
- [Problem 1: one thread, one frame at a time](#problem-1-one-thread-one-frame-at-a-time)
- [Problem 2: work that does not fit in a frame](#problem-2-work-that-does-not-fit-in-a-frame)
- [Problem 3: a finger moving 120 times a second](#problem-3-a-finger-moving-120-times-a-second)
- [Problem 4: long lists](#problem-4-long-lists)
- [Problem 5: how fast the JavaScript itself runs](#problem-5-how-fast-the-javascript-itself-runs)
- [Open questions](#open-questions)
- [Try it](#try-it)

## The idea

A phone app framework written in JavaScript has to answer one question:
where does the JavaScript run, and how does it reach the native views?

**React Native** runs JavaScript on its own thread. The UI thread, where
UIKit draws, stays free. The cost is distance: a change made in JavaScript
has to cross to the UI thread before it shows, and a native view cannot ask
JavaScript a question and get the answer straight away.

**Nitro UI** puts JavaScript on the main thread, next to UIKit. JavaScript
calls UIKit directly and gets an answer in the same step. When a list asks
"what goes in row 412?", JavaScript can draw that row before the list
continues. Nothing waits for another thread.

The cost moves too. The main thread is also the thread that draws every
frame. Any time JavaScript spends is time the screen cannot update. A slow
function no longer makes one feature slow; it freezes the whole app.

**Effect UI** is an Elm-style UI library built on Effect: a model, messages
that change it, and a view that describes the screen. It was written for
the browser and the terminal. It does not know about phones. It talks to
whatever it draws on through a small interface called a host.

This repository writes that host for Nitro UI, then pushes on the weak spot
of running on the main thread.

## The layers

```
app/                        the playground app: eighteen screens written in Effect UI
  │
packages/effect-ui-nitro    the host: Effect UI's calls turned into UIKit calls
  ├── NitroHost.ts            create, insert, remove, set props, touch, layout
  ├── FrameBudget.ts          splits big work across frames
  └── internal/list.ts        one Effect UI tree per list cell
  │
Nitro UI                    UIKit views as Swift objects JavaScript can call, layout, touch recognisers
  │
UIKit                       the views on screen

packages/nitro-note-index   a native module: search in Swift (or Kotlin), off the main thread
packages/nitro-shader-view  a native view: built-in shaders drawn on the GPU every frame
packages/nitro-system       a native module: sheets, context menus, speech, documents, camera
packages/nitro-fluid        a native module: springs that keep the finger's speed, 3D turns
packages/nitro-chat-scroll  a native module: Chat's scrolling, reply space and keyboard
```

Nitro UI was built for React, so its own host is React's reconciler. We
leave React out and put our host in that place:

```diff
 Effect UI screens
-React
-react-reconciler (Nitro UI's host)
+NitroHost.ts (our host, no React)
 Nitro UI native views
 UIKit
```

## What happens on a tap

```mermaid
sequenceDiagram
    participant UIKit
    participant Host as Our host
    participant EUI as Effect UI
    UIKit->>Host: tap recogniser fired on this view
    Host->>EUI: message "Plus"
    EUI->>EUI: update: count 3 → 4
    EUI->>EUI: view: compare the new screen with the old one
    EUI->>Host: setProp(label, text "4")
    Host->>UIKit: label.text = "4", then layout once
```

All of it happens on the main thread, in one go. The host records the
changes Effect UI asks for and touches UIKit only in one final step
(`commit`), so the screen never shows half an update. The details are in
[docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md).

A tap is cheap. The next sections are about the cases that are not.

## Problem 1: one thread, one frame at a time

A newer iPhone draws a frame every 8 ms (every 16 ms on older ones). Between
frames, the main thread has to handle touches, run our JavaScript, lay out
the views, and draw. If our JavaScript takes 30 ms, three or four frames are
missed. Scrolling stops, a drag stops following the finger, an animation
jumps.

There is a second, quieter trap. JavaScript has two kinds of "later":

- a **microtask** (a resolved promise, most of Effect's own scheduling) runs
  before the thread goes back to anything else. A long chain of microtasks
  is one long block.
- a **macrotask** (here, `requestAnimationFrame`) runs after the phone has
  had a chance to draw.

So splitting work into small async steps is not enough on its own. If every
step is a microtask, the phone still sees one long block. The pause has to
be a real one that lets a frame through.

**Where to see it:** the moving dot on the Frame budget and Search screens.
JavaScript moves it on every frame. When the main thread is blocked, the dot
stops. You can see a stall without reading any numbers.

## Problem 2: work that does not fit in a frame

Some work is simply bigger than 8 ms: building thousands of rows, searching
thousands of notes. There are two ways to deal with it, and this repository
tries both.

### Option A: split it across frames (in JavaScript)

`FrameBudget.ts` is an Effect service that runs work in chunks of about 6 ms
and waits for the next frame between them. It has two modes:

```
time →      frame  frame  frame  frame  frame  frame
No chunking [████████████████████ build all ████████]   frozen the whole time
Progressive [██]▢ [██]▢ [██]▢ [██]▢ [██]▢ [██]▢          shown as each chunk is done
Atomic      [██]▢ [██]▢ [██]▢ [██]▢ [██]▢ [█ show all]   shown together at the end

██ = our JavaScript    ▢ = the phone draws
```

- **Progressive** shows results as they come. The screen stays smooth, but
  it shows a half-built list for a while.
- **Atomic** computes in chunks but changes the screen once, at the end. If
  you press Stop, nothing is applied at all.

This is where Effect does real work for us:

- The job runs in a **fiber**, Effect's unit of work that can be paused and
  stopped. Stop interrupts the fiber between two chunks. No flags, no
  "is this still wanted?" checks in the loop.
- **Atomic** uses `acquireUseRelease` with the fiber's result: if the job
  finishes, the changes are applied; if it is stopped or fails, they are
  discarded. Half-applied state is not possible.
- The waiting between chunks is one service. The screen code says "do this
  work within the frame budget" and does not care how.

**Where to see it:** the Frame budget screen. Pick a size and Light or
Heavy, then build in each mode and watch the dot.

### Option B: leave the main thread (in native code)

In this setup JavaScript has only one thread: Hermes runs on the main
thread, and Nitro UI does not start a second JavaScript runtime. So
"background thread" means native code. `nitro-note-index` is a Nitro module
that does the search in Swift (Kotlin on Android):

```
JavaScript (main thread)                 Swift
──────────────────────────               ─────────────────────────────────────
setNotes(notes)               ───▶       copy them, build the index on a background thread
setQuery(text)                ───▶       store the text and return at once
                                         ┌ wait 40 ms after the last key (debounce)
                                         ├ drop any search for older text (switchToLatest)
                                         ├ search on a background thread
                                         └ come back to the main thread
results listener              ◀───       { query, ids, total, tookMs }
```

The main thread does two cheap things per key: store the text, and later
draw the results. Each result also carries the query it answered, so a slow
old search can never replace a newer one.

Swift's Combine and Kotlin's Flow already have the tools for this: wait for
a pause, cancel the old request, change threads. The module uses them rather
than rebuilding them in JavaScript.

On the Effect side, the screen sees a `NoteSearch` service: "set the query"
and "a stream of results". There are three versions of it:

| Layer | Where the search runs | Used for |
|---|---|---|
| `NoteSearch.Live` | Swift, off the main thread | the app |
| `NoteSearch.mainThread()` | JavaScript, on the main thread | the comparison on the Search screen |
| the fake | JavaScript, in tests | tests on Linux |

The screen code is the same in all three. That is the part of Effect we lean
on most here: where work runs is a choice made when the app is put
together, not something the screen has to know.

**Where to see it:** the Search screen. Pick 200,000 notes, then press Type
for me once in each mode. In Swift mode the dot keeps moving. In JavaScript
mode it stops on each letter, and the longest stall shown is about as long
as one search.

## Problem 3: a finger moving 120 times a second

Dragging something is the hardest case for this setup. UIKit reports the
finger's position about 120 times a second on newer iPhones, and the view
has to move on every one of those reports, on time, or the drag feels
sticky.

The Touch screen has two modes:

- **Through Effect UI.** Each movement becomes a message. Effect UI updates
  the model, works out the new screen, and the host moves the tile. It is
  the same path a button press takes, 120 times a second.
- **Direct.** The host's touch handler moves the tile itself with one call.
  Effect UI hears about the drag once, when the finger lifts.

In both modes JavaScript runs on every movement: Nitro UI has no way to move
a view with a finger without calling JavaScript. Direct mode shows how
smooth that can be when each step does almost nothing.

When the finger lifts, the tile springs back with UIKit's own spring
animation. Once it is started, UIKit runs that animation without
JavaScript.

React Native apps solve this with worklets: small functions copied to the UI
thread so a drag never waits for the JavaScript thread. Here JavaScript is
already on that thread, so the question changes. It is no longer "how do we
get closer to the UI thread" but "how little can we do per step".

**Where to see it:** the Touch screen. Drag in both modes.

The tile's spring back starts from rest, whatever speed the finger had, and
cannot be caught halfway. The Fluid screen goes further: a small native
module (`nitro-fluid`) starts each spring at the finger's speed, stops it
where it is when a finger lands on it, and turns views in 3D. The screen
picks targets by where a flick would land and rubber-bands past the ends,
as Apple's "Designing Fluid Interfaces" describes. Drag steps are still one
JavaScript call each; the springs cost JavaScript nothing per frame.
[docs/FLUID.md](docs/FLUID.md) has the details.

## Problem 4: long lists

A feed with thousands of rows cannot have thousands of views. iOS lists
(UICollectionView, RecyclerView on Android) keep only the rows on screen and
reuse them as you scroll.

That works against an Elm-style library, which wants to describe the whole
screen at once. Our answer:

- The list is Nitro UI's native list. UIKit decides which rows exist.
- Each row on screen is its own small Effect UI tree. When UIKit asks for
  row 412, the host draws that row's tree into the cell straight away,
  before UIKit continues. This only works because JavaScript is on the main
  thread.
- When something in one row changes (a Like), only that row's tree updates.

**Where to see it:** the Native list screen, a feed of 2,000 made-up posts
with rows of different heights. Scroll fast and tap Like.

One part is fragile: drawing a cell before UIKit continues relies on an
internal Effect UI key. A test (`test/list.test.ts`) fails if that ever
stops working.

## Problem 5: how fast the JavaScript itself runs

Nitro UI ships its own Hermes, the JavaScript engine React Native uses.

```
DEBUG
  bun run start serves main.js (plain JavaScript)
  the app downloads it, Hermes turns it into bytecode on the phone, then runs it step by step

RELEASE
  at build time, on your Mac:
    React and Nitro UI's own packages → Static Hermes → C → machine code in the app
    everything else                   → hermesc → main.hbc (bytecode)
  the app loads main.hbc, with no download and no translation on the phone
```

**Bytecode** is a list of instructions Hermes reads and carries out one by
one. **Static Hermes** compiles JavaScript into C, which Xcode then turns
into the same kind of machine code as Swift. The processor runs it directly.

Nitro UI compiles only its own packages that way. Our app uses no React, so
in a normal Release build Effect, Effect UI and our host, which is nearly
all the work on each tap, drag and frame, stay bytecode.

The experiment: a switch, `NITRO_STATIC_EFFECT=1`, that compiles Effect,
Effect UI and the host to machine code as well. On Linux, the bundled
Static Hermes compiles all of it with no errors, including the generators
Effect uses for `Effect.gen`. Whether it runs correctly, and how much faster
it is, still has to be measured on a Mac. See
[docs/STATIC_HERMES.md](docs/STATIC_HERMES.md).

## Open questions

- **How much does Static Hermes help code without types it can trust?**
  Effect is plain JavaScript once TypeScript removes its types. Static
  Hermes is fastest on code it can type, so the gain is unknown.
- **Can Effect's scheduler know about frames?** Today the frame budget is a
  service the screen calls. A scheduler that yields to the phone on its own
  when a frame is due would protect every fiber, not only the ones written
  for it.
- **Is there a cheaper path for touch?** A drag in Direct mode still calls
  JavaScript on every step. A native "follow the finger" behaviour in Nitro
  UI would remove that.
- **Where is the line between JavaScript and native?** The search moved to
  Swift because it was heavy. A rule for when to make that move, and a
  standard Effect shape for such modules, would help others.
- **Android.** Everything here was built for iOS first. Android was not
  built.

## Try it

### The eighteen screens

The menu lists them. Back, top left, returns to the menu.

| Screen | What to try |
|---|---|
| Chat | Send a question. The reply streams in word by word as markdown. Press Stop mid reply; scroll up while it streams and press Latest. Press Mic and speak; press + to attach a file; long-press a message for Select and Reply. See [docs/CHAT.md](docs/CHAT.md). |
| Native chat | The same conversation as Chat, drawn by one native view. Send a question: it moves to the top and the reply is written into the space under it. Scroll up while it streams and press the down arrow. Open and drag down the keyboard. Long-press a message for Copy and Reply. See [docs/NATIVE_CHAT.md](docs/NATIVE_CHAT.md). |
| Fluid | Throw a card, catch one in flight, flip the card, flick the sheet. See [docs/FLUID.md](docs/FLUID.md). |
| Breathing library | A card per pattern, each a small dot form breathing on its own. Tap the bookmark, then a card to breathe. See [docs/EXPLORATIONS.md](docs/EXPLORATIONS.md). |
| Breathing | Pick a pattern and press Start. The orb eases on the GPU; JavaScript acts once per phase. |
| Dot sphere | Press Start. A sphere of dots turns slowly and swells as you breathe in. |
| Flower breathing | Press Start. Two breaths in, one long out, four rounds; the rings of dots open and loosen, then Well done. |
| Mood map | Slide the field and let go: it slides a short way and a feeling settles in the middle, changes shape, and a pill comes up. Tap a bubble. |
| Tracking | Follow the flashing dots for 8 seconds, then tap them. Watch the dropped frames. |
| System | Open the sheet and drag it between heights; long-press the card; Listen and speak; pick a file and read it; allow the camera and take a photo (a phone only). |
| Counter | Press Minus, Reset and Plus. Each press changes the number at once. |
| Typing | Type. The text is echoed below, with a count. It stops at 40 letters. |
| Native list | Scroll the feed fast. No row should be cut off. Tap Like: only that row changes. |
| Touch | Drag the tile in Direct and in Through Effect UI. Let go: it springs back. |
| Frame budget | Build in each mode and watch the dot. On a fast Mac use 50,000 Heavy. |
| Search | Pick 200,000 notes, then Type for me in each mode. Watch the dot and the longest stall. |
| Glass | Drag the panel over the stripes. Liquid Glass on iOS 26 and later. |
| Shaders | Watch the thinking bar and the grain. Faint and Strong change one uniform. |

The exact text each screen shows is in
[docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md#what-each-screen-should-show).
Shaders, Breathing, Tracking, the shader view and the game's rules are in
[docs/SHADERS_AND_GAMES.md](docs/SHADERS_AND_GAMES.md); System is in
[docs/SYSTEM.md](docs/SYSTEM.md); the library, Dot sphere, Flower breathing
and Mood map are in [docs/EXPLORATIONS.md](docs/EXPLORATIONS.md).

### Build on a Mac

You need an Apple Silicon Mac, Xcode 27 and [Bun](https://bun.sh).

```sh
bun install       # at the root: installs, applies the patch, prepares the app's native modules
cd app
bun run native    # once: makes ios/ and android/ from Nitro UI's templates
```

`bun run native` ends with `Prepared EuiNitro: resolved framework sources
and 7 app modules.` The six modules are the note index, Liquid Glass,
the shader view, nitro-system, nitro-fluid and nitro-chat-scroll.

`bun run native` also adds the microphone, speech, camera and photo
privacy strings to `ios/NitroUI/Info.plist`; see
[docs/SYSTEM.md](docs/SYSTEM.md#permissions).

#### Simulator

Xcode 27 shows simulators in Device Hub; there is no Simulator app.
`nitro-ui` boots the simulator itself. If you have no iPhone simulator,
make one:

```sh
xcrun simctl list devicetypes | grep iPhone     # copy a device type id
xcrun simctl create "iPhone 17" <device type id>
```

Debug builds load their JavaScript from the dev server. From `app/`:

```sh
bun run start     # then press i
```

Press `r` in that terminal to reload after a JavaScript change, and
`shift+i` to open the last build without building again. You only rebuild
after a change to Swift.

To pick a simulator yourself, keep the dev server running and, in a second
terminal:

```sh
xcrun simctl list devices available             # copy the UDID
bun run ios --device <UDID>
```

A Release build needs no dev server, and its timing is closer to a phone's:

```sh
bun run ios --device <UDID> --release
```

#### iPhone

1. `open ios/NitroUI.xcodeproj`
2. Select the `NitroUI` target, then Signing & Capabilities, and pick your
   team. If the bundle identifier `com.example.euinitro` is taken, change
   it.
3. Product > Scheme > Edit Scheme > Run > Build Configuration: `Release`.
4. Pick your iPhone and press Run.

#### After a change

The app imports the packages through the Bun workspace, so the dev server
sees a change at once. After a change to the Swift or the spec of the note
index or the shader view, run `bun install` again (it runs Nitrogen) and
rebuild.

### Checks that run without a Mac

From the root:

```sh
bun run test         # Vitest, all six packages, in Node against a fake phone
bun run typecheck    # the packages and the app
```

From `app/`:

```sh
bun run bundle         # the iOS JavaScript bundle, to .nitro/check/main.js
bun run smoke          # runs that bundle in Node against the fake phone
bun run static-split   # shows which modules a Release build compiles to native code
```

`smoke` opens the menu, opens every screen and does one thing on each
(Chat with Mic, Attach and a message's menu, then Native chat with a
streamed reply), and checks that nothing logs
an error. It checks the wiring, not UIKit or timing.

### Patches

`patches/nitro-ui-bundler@0.2.0.patch` changes Nitro UI's bundler. Bun
applies it on `bun install`.

- **Simulator names.** `nitro-ui start` then `i` only picked simulators
  whose name starts with "iPhone", and failed with "Install an iPhone
  simulator in Xcode first." for any other name. The patch also accepts a
  simulator whose device type is an iPhone, whatever its name.
- **Static Hermes for Effect.** The opt-in `NITRO_STATIC_EFFECT=1` switch
  from Problem 5. Off by default.

### Status

The whole app has built and run on the iOS simulator, including the Swift in
`nitro-shader-view`, `nitro-system` and `nitro-fluid` (one microphone crash
on the simulator was fixed). The Swift in `nitro-chat-view` and
`nitro-chat-scroll` has not been compiled yet. Everything has also run on the
fake phone in Node and in the smoke run. Not yet run on a phone. Android was
not built. The Static
Hermes switch has only been checked on Linux: the split and the C output,
not a device. [docs/MORNING.md](docs/MORNING.md) has the steps for the
first build on a Mac and what to report. Per screen:
[docs/CHAT.md](docs/CHAT.md#what-still-needs-a-device),
[docs/NATIVE_CHAT.md](docs/NATIVE_CHAT.md#what-to-check-on-a-device),
[docs/FLUID.md](docs/FLUID.md#needs-a-mac-or-a-device),
[docs/SYSTEM.md](docs/SYSTEM.md#not-verified) and
[docs/SHADERS_AND_GAMES.md](docs/SHADERS_AND_GAMES.md).

### License

No license file at the root yet. `packages/effect-ui-nitro/src/vendor/nitro-ui`
carries Nitro UI's MIT license, and the vendored Effect UI package in
`packages/effect-ui-nitro/vendor` carries its own.
