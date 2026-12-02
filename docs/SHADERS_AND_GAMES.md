# Shaders, breathing and a tracking game

Three screens added to the playground, and the native view two of them
use:

- **Shaders**: a small "thinking" indicator for a chat, and a panel of calm
  grain.
- **Breathing**: an orb that grows as you breathe in and shrinks as you
  breathe out, for box breathing (4-4-4-4) and 4-7-8.
- **Tracking**: multiple object tracking (MOT), an attention game. Some dots
  flash as targets, then all of them wander for 8 seconds, then you tap the
  ones you followed.

The first two draw with a GPU shader and need no JavaScript per frame. The
game moves its dots from JavaScript on every frame, on purpose, and counts
the frames it drops.

## The shader view

`packages/nitro-shader-view` is a Nitro view module, built the way
`nitro-ui-glass` is: a Nitrogen spec (`src/specs/ShaderView.nitro.ts`) that
extends Nitro UI's `View`, a Swift class for iOS, a Kotlin class for
Android, and generated bindings in `nitrogen/generated`.

The view draws one built-in fragment shader over its whole area on every
frame. There is no way to send shader source from JavaScript; it picks one
of six by name:

| Name | What it draws |
|---|---|
| `breath` | A soft round orb. Its radius follows the phase: 0 small, 1 full. |
| `thinking` | A band of light that travels across the view, then rests. |
| `noise` | Slow clouds with fine grain over them. |
| `sphere` | Dots on a turning sphere, shaded by depth. See [EXPLORATIONS.md](EXPLORATIONS.md). |
| `cube` | A grid of dots on each face of a turning cube. |
| `bloom` | Rings of dots that open like a flower as the phase goes from 0 to 1. |

The dot shaders also read `count`, `dotSize` and `idle` (breathe on their
own 10 second cycle). A new `color` eases there over 0.8 seconds.

JavaScript sets these on the view:

| Property | |
|---|---|
| `shader` | Which of the three. |
| `color`, `backdrop` | 0xRRGGBBAA. The shader's colour, and what is behind it. |
| `intensity` | 0 to 1. |
| `paused` | Stops the shader's clock and any phase easing where they are. |
| `setPhaseTarget(target, seconds)` | Eases the phase from where it is now to `target` over `seconds`. |
| `ShaderView.isGpu` (static) | Whether this phone draws the shaders on the GPU. |

Time is kept on the native side. JavaScript never sends it.

### On iOS

`ShaderSurface` is a UIView with an `MTKView` filling it. The MTKView asks
for frames on the display's clock and calls `draw(in:)`, which:

1. moves `ShaderClock` on (time stops while paused),
2. reads the eased phase from it,
3. draws one triangle that covers the view with the chosen fragment
   function, passing the uniforms with `setFragmentBytes`.

The Metal source is a fixed string in `ios/ShaderSources.swift`, compiled
once per app run with `makeLibrary(source:)`. That avoids a `.metal` build
step in the Swift package. The view stops asking for frames when it leaves
the window or is paused. Children of a `shader` element sit above the
MTKView.

### On Android

`ShaderSurface` is a `NitroViewGroup` that draws in `onDraw`, under its
children. While it is on screen and not paused it asks `Choreographer` for
each frame and invalidates itself. On Android 13 and later (API 33) it draws
an AGSL `RuntimeShader` (sources in `ShaderSources.kt`). Below 13 it draws a
plain circle for `breath`, sized by the same phase rule, and a flat colour
for the other two. `isGpu` is false there.

### Without the module

When the app has no `nitro-shader-view`, the host still makes a `shader`
element: a plain view filled with `color`. A phase target scales it from
half size (phase 0) to full (phase 1) with `View.animate` on an ease in and
out curve. UIKit runs that animation, so there is still no JavaScript per
frame. Pause and resume pause the UIKit animation. The Breathing screen
gives the orb a corner radius of half its size, so the stand-in is a
circle.

`natives.shaderSupport` says which of the three cases the phone is in:
`gpu`, `plain` or `none`. The Breathing and Shaders screens print it.

### In Effect UI

`h.shader` is a box like `h.view`:

```ts
h.shader
  .layout({ width: 260, height: 260 })
  .style({ cornerRadius: 130 })
  .set({ shader: 'breath', color: '#4f7a74', backdrop: '#ffffff', intensity: 0.8, paused, phase })
```

`phase` is `{ value, seconds, step }`. The host calls `setPhaseTarget` only
when `step` changes, so a redraw for any other reason sends nothing, and two
targets in a row with the same value (breathe in, then hold) are both sent.

## What runs per frame, and where

| Screen | Per frame on the GPU or native side | Per frame in JavaScript | JavaScript otherwise |
|---|---|---|---|
| Shaders | the thinking and grain shaders | nothing | a button press |
| Breathing | the orb shader, easing the phase | nothing | once per phase: new cue text and a new target |
| Tracking | UIKit draws the moved views | step the world, one `setTranslation` per dot | phase changes and taps |

The Breathing cue says how long the phase lasts ("4 seconds. Round 2.")
rather than counting down each second. A countdown would wake JavaScript
once a second, and the point of the screen is that it wakes only at phase
boundaries.

## The breathing state machine

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Running: Start (step 0, round 1)
    Running --> Running: phase ended (next step; after the last, step 0 and round + 1)
    Running --> Paused: Pause (keep what is left of the phase)
    Paused --> Running: Resume (sleep for what was left)
    Running --> Idle: Stop, or a new pattern
    Paused --> Idle: Stop, or a new pattern
```

Each step of a pattern is a phase:

| Pattern | Steps |
|---|---|
| Box | breathe in 4 s, hold 4 s, breathe out 4 s, hold 4 s |
| 4-7-8 | breathe in 4 s, hold 7 s, breathe out 8 s |

The orb's target is 1 after breathing in and through the hold that
follows, and 0 after breathing out and through its hold. Entering a step
sets the cue and sends one phase target: the step's end value over the
step's length.

Timing is Effect's. While running, a Subscription keyed by a stretch number
reads the clock, then sleeps for what is left of the phase and sends
`StretchEnded`. Pause removes the Subscription, which interrupts the sleep,
gives the stretch a new number (so a message already on its way is
ignored), reads the clock to work out what was left, and sets the shader's
`paused`. Resume starts a new stretch for the rest. Stop sends the orb back
to small over 1.5 seconds. The tests run all of this under Effect's
`TestClock` (`test/breathing.test.ts`).

## The tracking game

### Rules

The rules and the motion are plain TypeScript in `playground/mot.ts`, with
no screen and no clock, and are tested on their own (`test/mot.test.ts`).

- A round: the targets flash for 2 seconds, all dots move for 8 seconds,
  then you tap as many dots as there were targets. The round is scored when
  the last one is tapped. Tapping a picked dot again lets it go.
- Level 1 is 8 dots, 3 targets, 70 points a second. Each level adds 10
  points a second; every third level adds a dot (up to 12), every sixth a
  target (up to 5). Level 20 is the hardest.
- A staircase: find every target and the next round is one level up; miss
  any and it is one level down, never below 1.
- Every random choice comes from a seed: each round's seed is the screen's
  seed plus the round number times 7919. The targets use their own stream
  of the same seed, so motion does not change them.

### Motion

The box is 320 points square, and a dot has a radius of 14 points.

- Dots start apart from each other and from the walls, with random
  headings.
- Each dot keeps a turning rate that drifts at random, within 1.2 radians a
  second, so paths curve smoothly instead of jittering.
- A dot that crosses a wall is reflected back inside and its heading is
  mirrored.
- Two dots that touch and are closing each mirror their heading off the
  line between them (speeds stay the same), then are pushed apart.
- Motion is worked out in fixed steps of 4 ms. A frame of any length runs
  as many whole steps as fit and keeps the rest for the next frame, so a
  long frame moves the dots as far as the short ones it replaces, and the
  same seed moves the same way at 60 or 120 Hz.

### The frame loop

Effect UI runs the round: phases, picks, score, level. Phases are timed with
Effect sleeps in Subscriptions. Effect UI draws only when the phase or a
pick changes.

A Mount on the box runs the frame loop. While the round is shown (cue and
tracking) it asks for every frame with `requestAnimationFrame`; while
tracking it steps the world by the time since the last frame, then calls
`setTranslation` on each dot's native view. No Message, no Model change, no
draw, as with the moving dot on the Search screen. The Mount reads its args
(round, seed, level, phase) from Effect UI as they change, makes a new
world for a new round, and stops asking for frames when the dots stop.

A frame meter (`playground/frameMeter.ts`) runs while the dots move. The
line under the box reads `Dropped frames: N. Longest frame: W ms.`; a frame
counts as dropped when it came more than 25 ms after the one before.

### Taking the per-frame work off JavaScript

The game keeps the per-frame work in JavaScript on purpose: it is the
playground's question of how much JavaScript the main thread can take each
frame. Moving it off would need:

- **A native view.** A Nitro view module that holds the dots as layers,
  with the motion of `mot.ts` written again in Swift and Kotlin and stepped
  on `CADisplayLink` or `Choreographer`. JavaScript would send `start(seed,
  level)` and `stop()`, and get back taps as dot indices (hit testing done
  natively) and the round's end. The three versions would have to agree
  step for step, so the seeded source and the step rule would need a shared
  fixture of expected positions, as `nitro-note-index` has for its search
  rule.
- **Or a shader.** A fragment shader can draw all the dots from their
  positions in a uniform array, but the positions still have to come from
  somewhere every frame. With closed-form paths (each dot's position a pure
  function of time, such as sums of sines folded into the box), the shader
  could draw them from time alone, and the native side would only work out
  positions for a tap. That gives up the bounces between dots.

Either way JavaScript would act only at phase changes and taps, as on the
Breathing screen.

## What each screen should show

- **Shaders.** A short bar with a band of light moving across it, and
  `Thinking` beside it. `Answer arrived` hides it; `Ask again` brings it
  back. Below, a grey panel with slow, faint clouds and grain. `Faint` and
  `Strong` change how strong it is. The last line says how shaders are drawn
  here.
- **Breathing.** `Box 4-4-4-4` and `4-7-8` at the top, a small orb in the
  middle, `Ready` under it. Press Start: the cue reads `Breathe in`, the line
  under it `4 seconds. Round 1.`, and the orb grows smoothly for 4 seconds.
  Then `Hold` (the orb stays full), `Breathe out` (it shrinks), `Hold`, and
  round 2. Pause freezes the orb where it is and the cue reads `Paused`;
  Resume carries on from there. Stop sends the orb back to small and the cue
  to `Ready`.
- **Tracking.** `Level 1: 8 dots, 3 to follow. Press Start.` and a grey box.
  Press Start: three dots flash green; after 2 seconds all are black and
  move for 8 seconds, bouncing off the walls and each other. Then `Tap the 3
  dots you followed.` Picked dots turn green. After the third:
  `N of 3 found. Level L next.` Found targets are green, missed ones pale
  green, wrong picks grey. `Next round` starts the next round.

## What needs a device

Nothing in `packages/nitro-shader-view/ios` or `android` has been compiled.
There was no Swift, Metal or Android toolchain where this was written. On a
Mac and a phone, check:

- that the Swift package builds and the app links `NitroShaderView`, and
  that `bun run native` lists six app modules (see the README);
- that the Metal source compiles at run time (a compile error shows as a
  blank view: `ShaderLibrary` returns nil), and the uniform struct lines up
  (the test in `nitro-shader-view/test` checks the names and order, not the
  byte layout);
- that the AGSL compiles on Android 13 and later, and the plain fallback
  below it;
- how the three shaders look, and whether the orb's easing matches the
  stand-in's `View.animate` closely enough;
- frame times on the Tracking screen at 60 and 120 Hz, and whether the dots
  keep up with 12 at full speed;
- the GPU cost of a full-screen shader (the grain panel and the 260 point
  orb), and battery use, on an older phone.

## Tests

Run from the root with `bun run test`.

- `nitro-shader-view/test/sources.test.ts`: every shader name has a Metal
  function and an AGSL program, and the uniforms have the same names in the
  same order in the Metal struct, the Swift struct, the AGSL declarations
  and the Kotlin setters.
- `effect-ui-nitro/test/shader.test.ts`: the `shader` element on the fake
  phone. Parameters reach the view; a phase target goes once per step; the
  stand-in scales with `View.animate` and pauses and resumes it.
- `effect-ui-nitro/test/breathing.test.ts`: phases advance with the right
  lengths under `TestClock`, the orb gets targets only at boundaries, Pause
  keeps what was left, and Stop ends it.
- `effect-ui-nitro/test/mot.test.ts`: the seeded source, levels, scoring,
  targets, wall and dot bounces, staying in the box, and no overlap on a
  crowded fast level.
- `effect-ui-nitro/test/tracking.test.ts`: whole rounds on the fake phone,
  with dots moved by fake frames, taps, the score, the level steps and the
  dropped-frame count.

Each was seen to fail, either before the code existed or with a defect put
in on purpose.
