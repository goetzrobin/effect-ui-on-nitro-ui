/**
 * The shapes a breathing session can take on screen, each a built-in
 * shader of nitro-shader-view: what it draws, how big, in which colour, and
 * where its phase goes at the end of each kind of step.
 *
 * JavaScript sends these only when a step begins: one phase target, and a
 * colour when the form tints by phase. The shader eases between them on
 * its own clock.
 */
import type { ShaderName } from '../src/nitro/types.ts'
import type { BreathPhase, PatternId } from './breathPattern.ts'
import * as Look from './look.ts'

export type FormId = 'orb' | 'sphere' | 'sparseSphere' | 'cube' | 'bloom'

/** Where a session is: a step's phase, or at rest before Start, or done. */
export type FormMoment = BreathPhase | 'rest' | 'done'

export interface Form {
  readonly id: FormId
  readonly shader: ShaderName
  /** Width and height, in points. */
  readonly size: number
  /** Round corners, so a plain stand-in is a circle. */
  readonly round: boolean
  readonly intensity: number
  readonly count?: number | undefined
  readonly dotSize?: number | undefined
  readonly colorOf: (moment: FormMoment) => string
  readonly targetOf: (moment: FormMoment) => number
}

/** Full after breathing in, small after breathing out, as the orb has always done. */
const swell = (moment: FormMoment): number =>
  moment === 'inhale' || moment === 'inhaleMore' || moment === 'holdFull' ? 1 : 0

export const forms: Readonly<Record<FormId, Form>> = {
  orb: { id: 'orb', shader: 'breath', size: 260, round: true, intensity: 0.8, colorOf: () => Look.SEA, targetOf: swell },
  sphere: {
    id: 'sphere',
    shader: 'sphere',
    size: 300,
    round: false,
    intensity: 1,
    count: 480,
    dotSize: 0.0095,
    colorOf: () => Look.INK,
    targetOf: swell,
  },
  sparseSphere: {
    id: 'sparseSphere',
    shader: 'sphere',
    size: 300,
    round: false,
    intensity: 1,
    count: 200,
    dotSize: 0.011,
    colorOf: () => Look.INK,
    targetOf: swell,
  },
  cube: {
    id: 'cube',
    shader: 'cube',
    size: 300,
    round: false,
    intensity: 1,
    count: 216,
    dotSize: 0.011,
    colorOf: () => Look.INK,
    targetOf: swell,
  },
  // A flower of dots: close in on the first breath in, open further on the
  // second, spread wide and loose on the long breath out, and gathered in
  // when the session is done. Each kind of step has its own tint.
  bloom: {
    id: 'bloom',
    shader: 'bloom',
    size: 300,
    round: false,
    intensity: 1,
    dotSize: 0.013,
    colorOf: moment =>
      moment === 'inhale' ? Look.SEA : moment === 'inhaleMore' || moment === 'holdFull' ? Look.OCHRE : moment === 'exhale' || moment === 'holdEmpty' ? Look.SLATE : Look.INK,
    targetOf: moment =>
      moment === 'inhale' ? 0.35 : moment === 'inhaleMore' || moment === 'holdFull' ? 0.6 : moment === 'exhale' || moment === 'holdEmpty' ? 1 : 0,
  },
}

/** The form each pattern takes in the library. */
export const formOfPattern: Readonly<Record<PatternId, FormId>> = {
  sigh: 'bloom',
  box: 'cube',
  '478': 'sphere',
  coherent: 'sparseSphere',
}
