# Motion explorations

Four screens that try out motion ideas taken from reference apps: the
idea and the behaviour, not their colours, type or layout. They sit in the
menu after Fluid:

| Screen | What it is |
|---|---|
| Breathing library | A card per breathing pattern, each with a small live dot form. Tap one to breathe. |
| Breathing | The orb, as before (box and 4-7-8). |
| Dot sphere | Box or 4-7-8 on a slowly turning sphere of dots. |
| Flower breathing | The physiological sigh, as rings of dots that open like a flower. |
| Mood map | A field of feelings you slide like pucks on a sand table. One settles in the middle and changes shape. |

The pieces:

```
packages/nitro-fluid
  ├── src/types.ts                 shape(view, outline, spring): an outline under a view that springs into the next
  ├── ios/FluidShapeLayer.swift    a CAShapeLayer whose path springs (new)
  └── android/.../FluidShapeDrawable.kt   the same as a background drawable (new, not run)
packages/nitro-shader-view
  ├── ios/ShaderSources.swift      sphere, cube and bloom in Metal
  └── android/.../ShaderSources.kt the same in AGSL
packages/effect-ui-nitro
  ├── src/internal/morph.ts        the morph element
  └── playground
      ├── moodMap.ts               the Mood map's maths
      ├── moodScreen.ts            the Mood map screen
      ├── breathPattern.ts         the patterns, now with the sigh and coherent breathing
      ├── breathForms.ts           the shapes a session can take on screen
      ├── breathIcons.ts           nose, mouth, check and bookmark line drawings
      ├── breathing.ts             one session for every breathing screen
      └── breathingLibrary.ts      the library
```

## Mood map

Sixty-four feelings on a hex grid, eight rows of eight. The top row has
the most energy and the bottom the least; in each row the leftmost is the
least pleasant. So a bubble's place on the grid is its place in the mood
model, and its colour comes from that place: warm red for lively and
unpleasant, yellow for lively and pleasant, green for calm and pleasant,
slate blue for low and unpleasant, with muted greys between. The middle of
the colour grid is grey on purpose, so red and blue never blend into
purple. A test checks that no mood comes out purple.

What happens:

- **Drag.** The field follows the finger one to one. Past the first or last
  bubble it rubber-bands.
- **Let go.** The flick is projected with much more friction than a scroll
  view (a deceleration rate of 0.985 rather than 0.998), so it slides a
  short way: a firm flick at 1,000 points per second carries about 66
  points, one bubble. The bubble nearest that point is picked, and the field
  springs there, starting at the finger's speed. The spring is soft (0.7 s,
  damping 0.82), so it lands with a little give.
- **Grab during the glide.** The field stops under the finger.
- **The lens.** Bubbles are largest in the middle (1.2) and shrink smoothly
  with distance (a Gaussian falloff over 170 points, down to 0.5).
- **The morph.** The bubble nearest the middle turns from a circle into
  its own shape (a rounded square, a notched circle, a wave edge, a circle
  with a bite out of it, four lobes, an arch with a flat bottom, a rounded
  triangle). The one before turns back. While dragging, the shape follows
  whichever bubble is nearest the middle.
- **The pill.** 350 ms after the field settles, a pill comes up from the
  bottom with the feeling, one line about it, and an arrow. It goes as soon
  as the field moves.
- **Tap a bubble.** The field snaps it to the middle.

The phase is an explicit tagged state that Effect UI owns: `Idle`,
`Dragging`, `Gliding({ target })`, `Settled({ index })`.

## Dot sphere, Flower breathing and the library

All breathing screens now run one session (`breathing.ts`). Where it is
is an explicit tagged state: `Idle`, then one state per kind of step
(`Inhale`, `InhaleMore`, `HoldFull`, `Exhale`, `HoldEmpty`, each with its
round), and `Done` for a pattern with a set number of rounds. A session
draws one of five forms:

| Form | Shader | Used by |
|---|---|---|
| orb | `breath` | Breathing; any form where the phone has no GPU shaders |
| sphere | `sphere`, 480 dots | Dot sphere; 4-7-8 in the library |
| sparse sphere | `sphere`, 200 dots | coherent breathing in the library |
| cube | `cube`, a 6 by 6 grid per face | box breathing in the library |
| bloom | `bloom`, five rings around a middle dot | Flower breathing; the sigh in the library |

The patterns:

| Pattern | Steps | Rounds |
|---|---|---|
| Box | in 4, hold 4, out 4, hold 4 | until Stop |
| 4-7-8 | in 4, hold 7, out 8 | until Stop |
| Physiological sigh | in through the nose 2, in a bit more 1, out through the mouth 6 | 4, then Done |
| Coherent | in 5.5, out 5.5 | until Stop |

**Dot sphere.** A few hundred dots on a Fibonacci lattice over a sphere
that turns slowly and leans towards you. Front dots are larger and darker,
back dots small and pale. Breathing in swells the sphere and darkens the
dots; breathing out settles them. Where the phone draws no GPU shaders,
the orb stands in: a few hundred small views would be too heavy.

**Flower breathing.** Rings of dots: close in on the first breath in,
open further on the second, spread wide on the long breath out, each dot
drifting a little as they loosen. Each kind of step has its own tint (sea
green, ochre, slate blue, from `look.ts`), and the colour eases on the
GPU over 0.8 s. Under the cue, a small line drawing of a nose or a mouth
turns into the other (a morph element), and into a check at the end: "Well
done".

**Breathing library.** Two columns of cards. Each preview breathes on its
own: the shader's `idle` mode runs a 10 second cycle on the native clock,
with no phase targets and no JavaScript. A card's bookmark is its own field
in the Model, kept in memory. Tap a card to open that pattern at full size;
All patterns goes back.

## What runs per frame, and where

| Screen | Per frame on the native side or GPU | Per frame in JavaScript | JavaScript otherwise |
|---|---|---|---|
| Mood map, dragging | UIKit draws the moved views | one pan step: one `setTranslation` on the plane and one `setScale` per bubble (64) | a Message when a new bubble is nearest the middle |
| Mood map, gliding | Core Animation springs the morph | the snap spring's value, then the same transforms | a Message on release and on landing |
| Mood map, at rest | nothing | nothing | taps |
| Morphs | Core Animation springs the path and fill | nothing | one `fluid.shape` call per changed outline |
| Dot sphere, Flower, sessions | the shader draws every dot and eases the phase and colour | nothing | once per phase: cue, target, tint |
| Library previews | the shaders breathe on their own clock; a preview out of sight skips its GPU work | nothing | taps |

The Mood map's motion is JavaScript on purpose: the bubbles' scales depend
on where the plane is, so whatever moves the plane has to set them too. A
spring run natively on the plane would leave the scales behind. Effect UI
does not draw during a drag: a Mount on the field owns the pan recogniser
and the snap, as the Tracking game's Mount owns its dots.

How the shaders find their dots without a loop over all of them:

- **sphere**: the pixel's point on the sphere, front and back, is turned
  back into the sphere's own space. The lattice numbers its points by
  height, so only the few near that height can touch the pixel; near the
  edge the window grows. About 40 points per pixel near the middle (two
  windows of 19), up to 178 at the edge, instead of 960. A Python port of the Metal code drew the
  same image as a pass over every point.
- **cube**: the ray through the pixel meets the cube in front and behind;
  at each, the nearest grid dot on that face is drawn.
- **bloom**: for each ring, the angle of the pixel picks the nearest dot
  and its two neighbours.

## Tests

On Linux, in Node, from the root with `bun run test`:

- `effect-ui-nitro/test/moodMap.test.ts`: the hex grid, the bubble nearest
  the middle for an offset, the sand-table projection, the lens, the
  colours (smooth, no purple) and the outlines (same point count, same
  circle).
- `effect-ui-nitro/test/moodScreen.test.ts`: drag, release, glide and
  settle through the phases; the pill only when settled and after its
  delay; the release speed carried into the snap; a grab stops the glide; a
  tap selects; the morph asked for on the new middle bubble and undone on
  the old.
- `effect-ui-nitro/test/morph.test.ts` and `nitro-fluid/test/fake.test.ts`:
  the morph element and the fake's `shape`.
- `effect-ui-nitro/test/breathSessions.test.ts`: the sigh's phases and
  lengths under `TestClock`, Done after its rounds, the nose, mouth and
  check, one target and one tint per phase and nothing between, the dot
  sphere's uniforms set once.
- `effect-ui-nitro/test/breathingLibrary.test.ts`: cards to shapes, idle
  previews, a bookmark toggles one card, a card opens the right session,
  the menu order.
- `nitro-shader-view/test/sources.test.ts`: the six shader names, and the
  uniforms in the same order in Metal, Swift, AGSL and Kotlin.

Each was seen to fail, before the code or with a defect put in on purpose.
`bun run smoke` in `app/` opens all four screens in the real bundle.

## What to check on a device

None of the new native code has been compiled. New files and changes:

- `packages/nitro-fluid/ios/FluidShapeLayer.swift` (new), and the
  regenerated `nitrogen/generated` for `shape` and `FluidShape`
- `packages/nitro-fluid/android/.../FluidShapeDrawable.kt` (new)
- `packages/nitro-shader-view/ios/ShaderSources.swift`, `ShaderSurface.swift`,
  `HybridShaderView.swift`, and the regenerated bindings
- `packages/nitro-shader-view/android/.../ShaderSources.kt`,
  `ShaderSurface.kt`, `HybridShaderView.kt`

Roughly by risk:

1. That the Metal source still compiles at run time. A compile error shows
   as a blank shader view for every shader, not only the new ones, since
   they share one library.
2. That the uniform struct still lines up: three floats were added after
   the two colours, at bytes 64, 68 and 72, 80 in all.
3. The sphere's GPU cost at 300 points on an older phone, and four
   previews at once in the library.
4. Whether a `CASpringAnimation` on `path` blends the two outlines point by
   point, and whether animating `fillColor` from a clear colour looks right
   on the bookmark.
5. The Mood map's drag: 64 `setScale` calls and one `setTranslation` per
   pan step. If it lags, scale only the bubbles near the middle.
6. Whether the bubble's tap and the field's pan get along: a short drag
   that starts on a bubble should not also select it.
7. Whether the off-screen check (`convert(bounds, to: window)` each frame)
   pauses previews when the library scrolls.
8. AGSL: loops with a fixed bound and the dot shaders on Android 13 and
   later; the shape drawable as a view background.
