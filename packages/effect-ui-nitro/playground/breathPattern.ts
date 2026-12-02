/**
 * Breathing patterns as data: the steps of one round, how long each lasts,
 * what the cue says, and whether the breath goes in through the nose or out
 * through the mouth. A pattern with `rounds` ends after that many; the
 * others go on until stopped. The breathing screens step through a
 * pattern; nothing here knows about time.
 */
export type BreathPhase = 'inhale' | 'inhaleMore' | 'holdFull' | 'exhale' | 'holdEmpty'

export interface BreathStep {
  readonly phase: BreathPhase
  readonly seconds: number
  /** What the cue says, when it should differ from the phase's usual words. */
  readonly cue?: string | undefined
  /** The nose or the mouth, shown as a small drawing under the cue. */
  readonly via?: 'nose' | 'mouth' | undefined
}

export type PatternId = 'box' | '478' | 'sigh' | 'coherent'

export interface BreathPattern {
  readonly id: PatternId
  readonly name: string
  readonly steps: ReadonlyArray<BreathStep>
  /** How many rounds make a session. None: until Stop. */
  readonly rounds?: number | undefined
}

export const patterns: Readonly<Record<PatternId, BreathPattern>> = {
  box: {
    id: 'box',
    name: 'Box 4-4-4-4',
    steps: [
      { phase: 'inhale', seconds: 4 },
      { phase: 'holdFull', seconds: 4 },
      { phase: 'exhale', seconds: 4 },
      { phase: 'holdEmpty', seconds: 4 },
    ],
  },
  // 4-7-8 has no hold after breathing out.
  '478': {
    id: '478',
    name: '4-7-8',
    steps: [
      { phase: 'inhale', seconds: 4 },
      { phase: 'holdFull', seconds: 7 },
      { phase: 'exhale', seconds: 8 },
    ],
  },
  // The physiological sigh: a breath in through the nose, a second short
  // one on top of it, then a long slow breath out through the mouth.
  sigh: {
    id: 'sigh',
    name: 'Physiological sigh',
    rounds: 4,
    steps: [
      { phase: 'inhale', seconds: 2, cue: 'Inhale', via: 'nose' },
      { phase: 'inhaleMore', seconds: 1, cue: 'Inhale a bit more', via: 'nose' },
      { phase: 'exhale', seconds: 6, cue: 'Exhale slowly', via: 'mouth' },
    ],
  },
  // Coherent breathing: about five and a half breaths a minute, in and out alike.
  coherent: {
    id: 'coherent',
    name: 'Coherent breathing',
    steps: [
      { phase: 'inhale', seconds: 5.5 },
      { phase: 'exhale', seconds: 5.5 },
    ],
  },
}

/** Where the orb is at the end of a step: full after breathing in, small after breathing out. */
export const targetOf = (phase: BreathPhase): number =>
  phase === 'inhale' || phase === 'inhaleMore' || phase === 'holdFull' ? 1 : 0

export const cueOf = (phase: BreathPhase): string =>
  phase === 'inhale' ? 'Breathe in' : phase === 'inhaleMore' ? 'Breathe in a bit more' : phase === 'exhale' ? 'Breathe out' : 'Hold'

/** What a step's cue says. */
export const cueOfStep = (step: BreathStep): string => step.cue ?? cueOf(step.phase)

/**
 * The step after `index`: the next one, the first of a new round, or the
 * end of the session when the last round is over.
 */
export const nextStep = (
  pattern: BreathPattern,
  index: number,
  round = 1,
): { readonly index: number; readonly newRound: boolean; readonly done: boolean } => {
  if (index + 1 < pattern.steps.length) return { index: index + 1, newRound: false, done: false }
  if (pattern.rounds !== undefined && round >= pattern.rounds) return { index, newRound: false, done: true }
  return { index: 0, newRound: true, done: false }
}

/** How long one round lasts, in seconds. */
export const roundSeconds = (pattern: BreathPattern): number => pattern.steps.reduce((sum, step) => sum + step.seconds, 0)
