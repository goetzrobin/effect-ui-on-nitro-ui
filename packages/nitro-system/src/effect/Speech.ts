/**
 * Speech: speech to text as an Effect service.
 *
 * - `requestPermission` asks for the microphone and speech recognition.
 * - `listen(options)` is a Stream of transcripts: partial ones as the
 *   person speaks, then the final one, and then it ends. An error fails it
 *   with SpeechError. Interrupting it (leaving the screen, `Stream.take`)
 *   cancels the session on the phone.
 * - `stop` stops listening; the final transcript for what was heard still
 *   comes through the stream.
 */
import { Cause, Context, Data, Effect, Layer, Queue, Stream } from 'effect'
import { FakeSpeechRecognizer } from '../testing'
import type { Permission, SpeechOptions, SpeechRecognizerApi, SpeechResult } from '../types'

export class SpeechError extends Data.TaggedError('SpeechError')<{ readonly message: string }> {}

export interface ListenOptions {
  /** A locale such as `en-US`. Default: the phone's. */
  readonly locale?: string | undefined
  /** Recognise on the phone only. Default false. */
  readonly onDevice?: boolean | undefined
}

export interface SpeechShape {
  readonly isAvailable: Effect.Effect<boolean>
  readonly requestPermission: Effect.Effect<Permission>
  readonly listen: (options?: ListenOptions) => Stream.Stream<SpeechResult, SpeechError>
  readonly stop: Effect.Effect<void>
}

/** The fake behind `Speech.Test`, so a test can say what was heard. */
export class TestSpeech extends Context.Service<TestSpeech, { readonly fake: FakeSpeechRecognizer }>()(
  'nitro-system/TestSpeech',
) {
  static readonly layer: Layer.Layer<TestSpeech> = Layer.sync(TestSpeech, () => ({ fake: new FakeSpeechRecognizer() }))
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

const make = (recognizer: SpeechRecognizerApi): SpeechShape => ({
  isAvailable: Effect.sync(() => recognizer.isAvailable),
  requestPermission: Effect.promise(() => recognizer.requestPermission()),
  listen: (options = {}) =>
    Stream.callback<SpeechResult, SpeechError>(queue =>
      Effect.acquireRelease(
        Effect.try({
          try: () => {
            const state = { isEnded: false }
            const native: SpeechOptions = {
              ...(options.locale === undefined ? {} : { locale: options.locale }),
              onDevice: options.onDevice ?? false,
            }
            recognizer.start(
              native,
              result => {
                Queue.offerUnsafe(queue, result)
                if (result.isFinal) {
                  state.isEnded = true
                  Queue.endUnsafe(queue)
                }
              },
              message => {
                state.isEnded = true
                Queue.failCauseUnsafe(queue, Cause.fail(new SpeechError({ message })))
              },
            )
            return state
          },
          catch: cause => new SpeechError({ message: messageOf(cause) }),
        }),
        // A session that ended by itself needs nothing; one cut short is cancelled.
        state => Effect.sync(() => state.isEnded || recognizer.cancel()),
      ),
    ),
  stop: Effect.sync(() => recognizer.stop()),
})

export class Speech extends Context.Service<Speech, SpeechShape>()('nitro-system/Speech') {
  /** A layer over any recogniser. `dispose` runs when the layer's scope closes, if it has one. */
  static layer(make_: () => SpeechRecognizerApi & { dispose?: () => void }): Layer.Layer<Speech> {
    return Layer.effect(
      Speech,
      Effect.map(
        Effect.acquireRelease(Effect.sync(make_), recognizer => Effect.sync(() => recognizer.dispose?.())),
        make,
      ),
    )
  }

  /** Over FakeSpeechRecognizer. Also provides TestSpeech. The native layer is in `nitro-system/effect/live`. */
  static readonly Test: Layer.Layer<Speech | TestSpeech> = Layer.effect(
    Speech,
    Effect.map(Effect.service(TestSpeech), ({ fake }) => make(fake)),
  ).pipe(Layer.provideMerge(TestSpeech.layer))
}
