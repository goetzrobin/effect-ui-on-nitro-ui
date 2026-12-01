import { Android, iOS, type HybridObject } from 'nitro-core'
import type { Permission, SpeechOptions, SpeechResult } from '../types'

export * from '#nitro/SpeechRecognizer'

/**
 * Speech to text: SFSpeechRecognizer with AVAudioEngine on iOS, and
 * android.speech.SpeechRecognizer on Android.
 *
 * One session at a time. After `start`, `onResult` gets partial
 * transcripts and then exactly one final one, or `onError` is called once.
 * Either ends the session. Both are called on the main thread.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridSpeechRecognizer' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridSpeechRecognizer' } })
export declare class SpeechRecognizer extends HybridObject {
  public constructor()
  /** Whether this phone can recognise speech now (a recogniser exists for the locale). */
  readonly isAvailable: boolean
  /** Asks for the microphone and speech recognition. Resolves with the weaker of the two answers. */
  requestPermission(): Promise<Permission>
  start(options: SpeechOptions, onResult: (result: SpeechResult) => void, onError: (message: string) => void): void
  /** Stops listening. The final transcript for what was heard still comes. */
  stop(): void
  /** Stops at once. Nothing more comes. */
  cancel(): void
}
