/**
 * Breathing patterns as data: the steps of one round, how long each lasts,
 * what the cue says, and where the orb should be at the end of it. The
 * Breathing screen steps through a pattern; nothing here knows about time.
 */
export type BreathPhase = 'inhale' | 'holdFull' | 'exhale' | 'holdEmpty'

export interface BreathStep {
  readonly phase: BreathPhase
  readonly seconds: number
}

export type PatternId = 'box' | '478'

export interface BreathPattern {
  readonly id: PatternId
  readonly name: string
  readonly steps: ReadonlyArray<BreathStep>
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
}

/** Where the orb is at the end of a step: full after breathing in, small after breathing out. */
export const targetOf = (phase: BreathPhase): number => (phase === 'inhale' || phase === 'holdFull' ? 1 : 0)

export const cueOf = (phase: BreathPhase): string =>
  phase === 'inhale' ? 'Breathe in' : phase === 'exhale' ? 'Breathe out' : 'Hold'

/** The step after `index`, and whether it starts a new round. */
export const nextStep = (pattern: BreathPattern, index: number): { readonly index: number; readonly newRound: boolean } =>
  index + 1 < pattern.steps.length ? { index: index + 1, newRound: false } : { index: 0, newRound: true }
