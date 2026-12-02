# Fluid interfaces

Apple's WWDC 2018 talk "Designing Fluid Interfaces" asks a few things of
anything a finger moves. This document says what each one means, how the
Fluid screen in the playground does it, and what runs where.

The pieces:

```
packages/nitro-fluid            a Nitro module: springs with a start velocity, stopped mid-flight, 3D turns
  ├── src/motion.ts               the math: projection, nearest target, rubber band, spring
  ├── src/Fluid.nitro.ts          the Nitro spec
  ├── ios/HybridFluid.swift       Core Animation springs, one per part of the transform
  ├── android/.../HybridFluid.kt  androidx.dynamicanimation springs, one per view property
  ├── src/testing/FakeFluid.ts    the same springs, played on a test clock
  └── src/effect/FluidMotion.ts   an Effect service: a spring is an Effect you can interrupt
packages/effect-ui-nitro
  ├── src/NitroHost.ts            .motion(...) and drags on views Fluid moves ("FLUID MOTION")
  └── playground/fluid.ts         the Fluid screen: cards, flip, sheet
```

## The principles

### 1. The view follows the finger, one to one

While a finger is down, the view is where the finger puts it, on every
step, with no lag and no smoothing.

Here, as on the Touch screen, the host moves the view itself. Each pan step
is one call into the Fluid module (`fluid.set`); no Message is sent and
Effect UI does not draw. The screen hears about the drag once, when the
finger lifts (`dragEnd`).

### 2. Anything moving can be caught

A view that is still springing stops the moment a finger lands on it, where
it is on screen, and the drag carries on from there. It does not jump to
where the spring was going.

The host does this when a pan begins on a view with `.motion(...)`: it asks
the module to stop the spring and report where the view is now, then drags
from that point. The screen gets `motionEnd` with `finished: false`.

**In the demo:** throw a card and grab it before it leaves. The line under
the cards says `Caught in flight. It stopped under the finger.` The card
under it shrinks back. Let go gently and it returns to the stack. The flip
card and the sheet can be caught the same way.

### 3. The finger's speed carries into the animation

When the finger lets go, the view keeps moving at the speed it had, and the
spring takes over from that speed. A spring that starts from rest after a
fast flick looks like the view hit a wall.

`dragEnd` carries the finger's velocity (points per second, and degrees per
second for a turn). The screen passes it back in `.motion({ to, velocity })`,
and the module starts the spring at that velocity. UIKit and Core Animation
take a spring's start velocity as a share of the distance left per second,
so 1,000 points per second with 200 points to go is 5 (`relativeVelocity`).
The module works that out per part of the transform.

**In the demo:** the line under each demo says the velocity at release.

### 4. Pick the target from where a flick would land

Where the finger lets go is not where the person meant the view to go. A
flick towards the top means "open", even if the finger lifted near the
bottom. Apple's answer is to project: work out where the view would come to
rest if it slowed down the way a scroll view does, and pick the target
nearest that point.

```
project(value, velocity) = value + velocity / 1000 * rate / (1 - rate)
```

with `rate` 0.998, UIScrollView's normal deceleration. At that rate a flick
at 1,000 points per second lands about 500 points further on.

**In the demo:**

- Cards: a card is thrown when its flick would land more than 150 points
  from the middle, whatever its position at release. A card let go far to
  the right but moving left slowly comes back; one moving left fast is
  thrown left.
- Flip: the turn's speed is projected the same way, and the card lands on
  the face nearest that, one face either way at most.
- Sheet: the sheet rests at whichever of its three heights is nearest where
  the flick would land.

The line under each demo says where the flick would land and what was
picked.

### 5. Rubber bands at the edges

Past the end of its range, a view still moves with the finger, but less and
less the further it goes, and never past a limit. A hard stop feels broken;
a rubber band says "this is the end" and still responds.

```
rubberBand(offset, dimension) = (1 - 1 / (offset * 0.55 / dimension + 1)) * dimension
```

A pull of 0.55 points per point at first, which gets harder and never
reaches `dimension`. `.drag({ bounds })` applies it on every step, worked
out from where the finger is, so it never adds up.

**In the demo:** drag the sheet below its lowest height or above full.

### 6. Springs, not curves

A curve with a fixed duration has to finish on time, whatever it started
from. A spring has no fixed path: it starts at any speed, from anywhere,
and settles. That is what makes 2 and 3 possible.

Every motion here is a spring given as a duration and a damping ratio
(`Nitro.Spring`), the way Nitro UI already takes them. The module turns it
into a stiffness with the same rule as Nitro UI's Android animator: the
spring settles in about `duration` seconds. A throw uses damping 1, so the
card carries on at the finger's speed and slows to a stop off screen with
no bounce.

## The three demos

| Demo | Drag | On release | Readout |
|---|---|---|---|
| Cards | `.drag({ tilt: 0.06 })`: the card follows the finger and leans as it goes sideways | `cardFate`: thrown left or right at the finger's speed, or back to the stack | `Let go at 1,500 pt/s, would land at 809: thrown right` |
| Flip | `.drag({ turn: 0.6 })`: a sideways drag turns the card about its vertical axis | `flipTarget`: the face nearest where the turn would stop. A tap flips it | `Let go turning at -480 deg/s, at -60 degrees: flips over` |
| Sheet | `.drag({ axis: 'y', bounds })`: up and down only, rubber band past the ends | `sheetStop`: low, middle or full | `Let go at -1,500 pt/s, would land at -488: full` |

The decisions are plain functions in `playground/fluid.ts`, so a test can
check them with given releases.

## The host: `.motion(...)`

```ts
h.view
  .motion({ to: { y: 200 }, velocity: { y: -1500 }, spring: { duration: 0.55, damping: 0.82 }, id: 3 })
  .drag({ axis: 'y', bounds: { minY: 0, maxY: 360 } })
  .on('dragEnd', ({ translationY, velocityY }) => Dropped({ y: translationY, velocityY }))
  .on('motionEnd', ({ id, finished }) => Settled({ id, finished }))
```

- On the first draw the view is put at `to`.
- When `to` or `id` changes, it springs there from wherever it is on
  screen, starting at `velocity`. A new `id` starts a new spring to the
  same place, for a second release with a new speed.
- `motionEnd` comes when a spring settles (`finished: true`) or is stopped
  by a finger or a newer motion (`finished: false`). A screen should only
  act on the `id` it asked for last.
- `spring: false` jumps.
- Without the module in the app, the view jumps to `to` with what Nitro UI's
  View can do, and does not turn in 3D.

Drag options that only work with `.motion(...)`: `axis`, `bounds`, `tilt`
and `turn`. `springBack` still works: with `.motion(...)` it springs to the
motion's `to` at the finger's velocity. Views without `.motion(...)` keep
the old translation path, so the Touch screen is unchanged.

## Outlines: `shape`

`fluid.shape(view, { points, fill, stroke, lineWidth }, spring)` draws a
closed outline under a view's content (a `CAShapeLayer` on iOS, a
background drawable on Android). Each later call springs the old outline
into the new one point by point, so all of one view's outlines have the
same number of points. The host's `morph` element uses it; the Mood map's
bubbles and the breathing cues' nose, mouth and check are morphs. See
[EXPLORATIONS.md](EXPLORATIONS.md).

## What runs where

| When | In JavaScript (main thread) | In UIKit / Core Animation |
|---|---|---|
| Each drag step | the pan handler reads the finger, works out the rubber band, tilt or turn (`dragged`), and makes one `fluid.set` call: a transform reset and five key path writes in Swift | draws the frame |
| Finger lifts | one `dragEnd` Message; the update projects and picks a target; Effect UI draws; the host starts one spring | |
| While a spring runs | nothing | Core Animation runs the springs in the render server, so they keep moving while JavaScript is busy |
| Finger lands mid-spring | `fluid.stop` works out where the view is from the spring's equation and puts it there | the animations are removed |
| Spring settles | one `motionEnd` Message | |

So the cost per frame is the same as the Touch screen's Direct mode: one
JavaScript call per pan step and no Effect UI work. Nitro UI has no drag
that stays on the native side, so the drag itself cannot get cheaper
without one. The springs cost JavaScript nothing per frame.

## The module

### Can a Nitro module take a Nitro UI view?

Yes. The spec imports `View` from `nitro-ui-renderer/hybrids` and takes it
as a parameter, as `nitro-ui-glass` and `nitro-ui-navigation` import it to
extend it. Nitrogen generates `any HybridViewSpec` in Swift (with
`import NitroUIRenderer`) and `com.margelo.nitro.renderer.HybridViewSpec`
in Kotlin. From there:

- iOS: `HybridViewSpec` conforms to Nitro UI's public `View` protocol, whose
  `view` is the UIView. Nitro UI's own `getAllowedChildView` does the same.
- Android: every Nitro UI view is a `NativeView`, whose `nativeState.view` is
  the Android View, as in `nitro-ui-glass`.

`Package.swift` is copied from `nitro-ui-glass` 0.2.0, which depends on
`NitroUIRenderer` the same way. The generated code was made here with
`bunx nitrogen` (in `packages/nitro-fluid`: `bun run specs`); it has not
been compiled.

### iOS: why not UIViewPropertyAnimator

The plan was `UIViewPropertyAnimator` with
`UISpringTimingParameters(dampingRatio:initialVelocity:)`, as Nitro UI's own
`animateSpring` does. Two things ruled it out:

- It animates the whole transform as one matrix, with one start velocity for
  everything in it. A turn and a move cannot each keep their own speed.
- Core Animation interpolates a matrix by breaking it into parts and taking
  the shortest way. A turn from 0 to 180 degrees has no shortest way, and 0
  to 360 is no change at all, so a flip would not turn.

So `HybridFluid.swift` adds one `CASpringAnimation` per part, on the
`transform.*` key paths Nitro UI's `View.swift` already uses for scale and
rotation: `translation.x`, `translation.y`, `scale`, `rotation.y` and
`rotation.z`. Each has its own start velocity, from and to. The stiffness
and damping come from the same rule as the fake and Android, and the
model value is set before the animations are added, so when they end the
view is already where it should be.

Where a view is mid-spring is worked out from the spring's equation
(`FluidSpringCurve.swift`, a copy of `springProgress` in `motion.ts`), not
read back from the layer. Reading a turn back from a matrix gives -160 for
200 degrees, and an ambiguous answer at 180.

Perspective: the module sets `m34 = -1 / perspective` (800 points by
default) on the layer's transform before it sets the parts.

### Android

One `SpringAnimation` per view property (`TRANSLATION_X`, `TRANSLATION_Y`,
`SCALE_X`, `SCALE_Y`, `ROTATION_Y`, `ROTATION`), with the same stiffness
rule and each property's own start velocity (points turned into pixels).
Android moves the real properties, so where a view is mid-spring is read
straight from it. androidx.dynamicanimation is already on the classpath:
Nitro UI's runtime depends on it. The 3D eye distance is set with
`cameraDistance = perspective * density * densityDpi / 72`, which should put
the eye as far away as on iOS; that was worked out, not seen.

### The fake and the Effect service

`FakeFluid` plays the same equation on a clock the test moves. The fake
phone has one on its own clock, so a test can throw a card, move time 60
ms, put a finger down and check the card stopped where it was.

`FluidMotion` is the module as an Effect service, for motion started from
Effect code rather than the host. A spring is an Effect that succeeds when
it settles; interrupting the fiber stops the spring where it is on screen.
That is principle 2 written as Effect's interruption.
`FluidMotion.Test` runs it on the fake. The playground does not use it: the
host calls the module directly, because a drag step is no place for a
fiber.

## Tests

On Linux, in Node:

- `nitro-fluid/test/motion.test.ts`: projection, nearest target, rubber
  band, relative velocity, and the spring (that it solves the spring
  equation for light, critical and heavy damping).
- `nitro-fluid/test/fake.test.ts` and `effect.test.ts`: the fake's springs,
  stopping and catching, and interrupting a spring through Effect.
- `effect-ui-nitro/test/fluid.test.ts`: `.motion(...)` and Fluid drags in the
  host: velocity into the spring, catching mid-spring, rubber band, tilt,
  turn, no module.
- `effect-ui-nitro/test/fluid-screen.test.ts`: the screen. Cards thrown or
  returned by projection, a card caught in flight, the flip, the sheet's
  heights for given velocities, the rubber band past both ends.

Each test was seen to fail, either first or against a defect put in on
purpose (a projection that ignores velocity, a catch that does not stop the
spring, a spring that drops the velocity, a rubber band that does not band).

`bun run bundle` and `bun run smoke` in `app/` throw a card in the real
bundle against the fake phone.

## Needs a Mac or a device

None of this native code was compiled. No Swift or Kotlin toolchain was
available.

Not verified:

- `packages/nitro-fluid/ios/HybridFluid.swift`
- `packages/nitro-fluid/ios/FluidSpringCurve.swift`
- `packages/nitro-fluid/android/src/main/java/com/margelo/nitro/fluid/HybridFluid.kt`
- `packages/nitro-fluid/Package.swift`
- everything nitrogen generated in `packages/nitro-fluid/nitrogen/generated`

Questions only a device answers, roughly by risk:

1. Whether Core Animation combines `transform.*` key path animations with a
   transform that has `m34` set, and keeps the perspective. If it does not,
   a fallback is to put the perspective on the parent's
   `sublayerTransform`.
2. Whether `CASpringAnimation.initialVelocity` is a share of the distance
   per second, as UIKit's spring timing is. The Swift assumes it is.
3. Whether the equation the module uses to say where a view is matches what
   Core Animation draws. If it drifts, a caught card jumps a little.
4. Whether the drag and the tap on the flip card get along: a short drag
   should not also flip it.
5. How the turn looks: the face's words swap when the flip is decided, at
   the finger's release, not when the card is edge-on. Nitro UI has no way
   to hide a layer's back face in a flattened tree; a
   `CATransformLayer`-backed view would be needed.
6. Android's eye distance, and whether its springs match iOS by feel.
7. The time each drag step takes in Hermes: one pan read, a little math,
   and one call that resets the transform and writes five key paths.

## What is not here

- The card under the top one grows when the top one is thrown, not in step
  with the drag. Growing with the drag would need the host to move two
  views per step.
- Turns are in degrees per second, with one velocity per part. A drag that
  both moves and turns a view would want those tied together.
- The fake ends every spring at its `duration`. A heavily damped spring
  really creeps in for longer; Core Animation's `settlingDuration` decides
  on the phone.
