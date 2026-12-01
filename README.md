# Effect UI on Nitro UI

[Effect UI](https://github.com/Effect-TS/ui) programs drawing native UIKit
views through [Nitro UI](https://github.com/margelo/nitro-ui). There is no
React. JavaScript runs in Hermes on the main thread, the same thread UIKit
draws on, and calls UIKit directly.

This repository is a small demo: a host package, one native module, and a
playground app with seven screens.

```
packages/effect-ui-nitro    the host, the frame budget, the native list, the playground screens, a fake phone for tests
packages/nitro-note-index   a Nitro module that searches notes in Swift (Combine) or Kotlin (Flow), with an Effect service
app/                        the Nitro UI app that runs the playground
docs/                       how it works, and the Static Hermes experiment
patches/                    a patch for nitro-ui-bundler (see Patches)
```

## How it works

- **The host** (`packages/effect-ui-nitro/src/NitroHost.ts`) is an Effect
  UI renderer host. Each element is one native view. Layout and style go
  through Nitro UI's own prop setters, copied into `src/vendor/nitro-ui`
  with their MIT license. Taps, presses and pans use UIKit gesture
  recognisers.
- **The frame budget** (`src/FrameBudget.ts`) is an Effect service that
  splits big work into chunks of about 6 ms and waits for the next frame
  between them, so the screen keeps moving. It can apply each chunk as it
  is ready, or all of them at the end.
- **The native list** uses Nitro UI's `ListView` (a UICollectionView). Each
  cell on screen is its own small Effect UI tree, drawn when UIKit asks for
  it.
- **Search off the main thread** goes through `nitro-note-index`. JavaScript
  sends the query and returns at once. Swift waits for typing to stop,
  searches on a background thread, and sends the results back on the main
  thread. The same search also runs in JavaScript on the main thread, so the
  two can be compared.

More detail is in [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md).

## The seven screens

The menu lists them. Back, top left, returns to the menu.

- **Counter.** A number with Minus, Reset and Plus. Each press changes the
  number at once.
- **Typing.** A text field, the text echoed under it, and a count of
  letters and changes. Typing past 40 letters cuts the field back to 40.
- **Native list.** A feed of 2,000 made-up posts with rows of different
  heights. Scroll fast and check that no row is cut off or overlaps the
  next. Tap Like: only that row is drawn again. Start a scroll with your
  finger on Like: it should still scroll.
- **Touch.** A pad that reads `Down` and `Up`, and a tile to drag that
  springs back. Try both modes. In Direct, the host moves the tile with no
  Message per step. In Through Effect UI, each step is a Message and a draw.
  If the tile lags your finger only in the second mode, the Message path is
  the cost.
- **Frame budget.** Builds 400, 5,000 or 50,000 rows, Light or Heavy, three
  ways: Progressive, Atomic and No chunking. Watch the moving dot. It stops
  when the main thread is busy. No chunking freezes it; Progressive should
  not. The status line shows the compute time and the late frames. On a
  fast Mac use 50,000 Heavy to see the freeze.
- **Search.** Notes searched in Swift off the main thread, or in JavaScript
  on it. Pick 200,000 notes, press Reset, then Type for me, once in each
  mode. With Swift the dot keeps moving. With JavaScript it stops and jumps,
  and the longest stall is about as long as one search.
- **Glass.** A panel you can drag over stripes. It is Liquid Glass on
  iOS 26 and later, and a plain view elsewhere.

The exact text each screen shows is in
[docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md#what-each-screen-should-show).

## Build on a Mac

You need an Apple Silicon Mac, Xcode 27 and [Bun](https://bun.sh).

```sh
bun install       # at the root: installs, applies the patch, prepares the app's native modules
cd app
bun run native    # once: makes ios/ and android/ from Nitro UI's templates
```

`bun run native` ends with `Prepared EuiNitro: resolved framework sources
and 2 app modules.` The two modules are the note index and Liquid Glass.

### Simulator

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

### iPhone

1. `open ios/NitroUI.xcodeproj`
2. Select the `NitroUI` target, then Signing & Capabilities, and pick your
   team. If the bundle identifier `com.example.euinitro` is taken, change
   it.
3. Product > Scheme > Edit Scheme > Run > Build Configuration: `Release`.
4. Pick your iPhone and press Run.

### After a change

The app imports both packages through the Bun workspace, so the dev server
sees a change at once. After a change to the note index's Swift or its spec,
run `bun install` again (it runs Nitrogen) and rebuild.

## Checks that run without a Mac

From the root:

```sh
bun run test         # Vitest, both packages, in Node against a fake phone
bun run typecheck    # both packages and the app
```

From `app/`:

```sh
bun run bundle         # the iOS JavaScript bundle, to .nitro/check/main.js
bun run smoke          # runs that bundle in Node against the fake phone
bun run static-split   # shows which modules a Release build compiles to native code
```

`smoke` opens the menu, presses through Counter, the native list, Frame
budget and Search, and checks that nothing logs an error. It checks the
wiring, not UIKit or timing.

## Patches

`patches/nitro-ui-bundler@0.2.0.patch` changes Nitro UI's bundler. Bun
applies it on `bun install`.

- **Simulator names.** `nitro-ui start` then `i` only picked simulators
  whose name starts with "iPhone", and failed with "Install an iPhone
  simulator in Xcode first." for any other name. The patch also accepts a
  simulator whose device type is an iPhone, whatever its name.
- **Static Hermes for Effect.** An opt-in switch, `NITRO_STATIC_EFFECT=1`,
  that compiles Effect, Effect UI and the host to native code in Release
  builds. Off by default. See [docs/STATIC_HERMES.md](docs/STATIC_HERMES.md).

## Status

Tested on the fake phone (Node) and on the iOS simulator. Not yet run on a
phone. Android was not built. The Static Hermes switch has only been
checked on Linux: the split and the C output, not a device.

## License

No license file at the root yet. `packages/effect-ui-nitro/src/vendor/nitro-ui`
carries Nitro UI's MIT license, and the vendored Effect UI package in
`packages/effect-ui-nitro/vendor` carries its own.
