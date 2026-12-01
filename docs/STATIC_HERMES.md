# Static Hermes for Effect

An experiment, off by default: compile Effect, Effect UI and the host to
native code in Release builds, and see whether the playground gets faster.

## Debug and Release

**Debug.** The app loads plain JavaScript from the dev server
(`bun run start`). Hermes compiles it to bytecode on the device as it runs.
Nothing is compiled ahead of time. Timing in Debug says little about a
Release build.

**Release.** `nitro-ui-bundler` (`src/release.ts` and
`src/staticFramework.ts`) splits the JavaScript in two:

- `framework.js`: React and `nitro-ui-core`, `-navigation`, `-renderer`
  and `-runtime`, with everything they import. Static Hermes (`shermes`)
  compiles this file to C, and Xcode compiles the C into the app as native
  code.
- `app.js`: everything else. `hermesc` compiles it to Hermes bytecode
  (`main.hbc`), which the Hermes interpreter runs. Effect, Effect UI, the
  host and the screens are all here.

Neither needs the dev server.

## What the switch changes

With `NITRO_STATIC_EFFECT=1` in the environment of a Release build, the
patched bundler also puts these in `framework.js`:

- `effect`
- `@effect/ui`
- `effect-ui-nitro`, the host (`packages/effect-ui-nitro/src`), but not its
  playground screens

These stay bytecode either way: the playground screens, the JavaScript side
of `nitro-note-index` (including the JS search), and `app/src/index.ts`.

`bun run static-split` in `app/` runs the same split without Xcode and
counts the modules on each side. On Linux it gave:

| | Switch off | Switch on |
|---|---|---|
| `framework.js` | 160 KB | 723 KB |
| `app.js` | 617 KB | 63 KB |
| Modules of `effect`, `@effect/ui`, the host in `framework.js` | 0, 0, 0 | 69, 42, 12 |
| C from `shermes` | 2.7 MB in 0.4 s | 11.4 MB in 1.1 s |

The whole playground bundle has no `eval`, `new Function` or `with`, and
`shermes -O -Xes6-block-scoping -Xasync-generators -emit-c` compiles all of
it with no errors. None of this has run on a device yet.

## Build both ways

From `app/`, on a simulator:

```sh
bun run ios --device <UDID> --release                         # switch off
NITRO_STATIC_EFFECT=1 bun run ios --device <UDID> --release   # switch on
```

`xcodebuild` passes the shell's environment to the build script that runs
the bundler, so the variable must be set in the shell that starts the
build. Xcode started from the Dock or Finder does not see it. For a phone,
quit Xcode and start it from a shell with the variable set (not tried):

```sh
NITRO_STATIC_EFFECT=1 /Applications/Xcode.app/Contents/MacOS/Xcode ios/NitroUI.xcodeproj
```

The first Release build with the switch on is slower: Xcode compiles about
11 MB of C. Switching back and forth makes Xcode compile the C again each
time.

To check which build you have, look at the size of the C file Xcode
compiled: about 3 MB with the switch off, about 11 MB with it on.

```sh
find .nitro/ios -name NitroUIFramework.c -exec ls -lh {} \;
```

If the app stops at launch with the switch on and not without it, the
compiled Effect code is the first suspect. Build again without the switch
to go on.

## What to compare

Build Release both ways and do each of these three times per build.

1. **Frame budget compute time.** 50,000 rows, Heavy, No chunking. Read
   `Compute: X ms` and `Late frames`. The per-row work is screen code, so
   it stays bytecode. What the switch changes is Effect's runtime around
   it (the FrameBudget service, fibers) and the draw.
2. **Search, JS on main.** 200,000 notes, JS on main, Reset, Type for me.
   Read `Longest stall: X ms` and `Searched in X ms`. The search itself is
   `nitro-note-index` code and stays bytecode; Effect's Stream and the
   Subscription around it move to native code.
3. **Touch through Effect UI.** Pick Through Effect UI and drag the tile
   quickly. Each pan step is a Message, an update, a view and a draw, which
   is mostly Effect UI and the host, so this is where the switch should
   show most. Watch whether the tile keeps up with your finger, and
   compare with Direct.

| | Switch off | Switch on |
|---|---|---|
| Frame budget, 50,000 Heavy, compute ms | | |
| Search 200,000, JS on main, longest stall ms | | |
| Touch, Through Effect UI, keeps up with the finger? | | |
