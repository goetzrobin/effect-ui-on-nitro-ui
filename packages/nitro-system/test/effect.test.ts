/**
 * The Effect services over the fakes: what a screen gets from each, and
 * what each does to the native object behind it.
 */
import { Cause, Effect, Exit, Fiber, Option, Scope, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { Camera, CameraError, Documents, DocumentError, Speech, SpeechError, TestCamera, TestDocuments, TestSpeech } from '../src/effect'
import type { CameraPreview, Photo } from '../src/types'

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>): Promise<A> => Effect.runPromise(Effect.scoped(effect))

/** Lets queued callbacks and fibers run. */
const tick = Effect.promise(() => new Promise<void>(resolve => setTimeout(resolve, 0)))

const failureOf = <E>(exit: Exit.Exit<unknown, E>): E | undefined =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined

describe('Speech', () => {
  it('listen: partial transcripts, then the final one, then the stream ends', () =>
    run(
      Effect.gen(function* () {
        const speech = yield* Speech
        const { fake } = yield* TestSpeech
        const fiber = yield* Stream.runCollect(speech.listen()).pipe(Effect.forkScoped)
        yield* tick
        expect(fake.isListening).toBe(true)
        expect(fake.options).toEqual({ onDevice: false })
        fake.hear('plan')
        fake.hear('plan the')
        fake.finish('Plan the week.')
        const heard = yield* Fiber.join(fiber)
        expect([...heard]).toEqual([
          { text: 'plan', isFinal: false },
          { text: 'plan the', isFinal: false },
          { text: 'Plan the week.', isFinal: true },
        ])
        expect(fake.cancels).toBe(0)
      }).pipe(Effect.provide(Speech.Test)),
    ))

  it('listen: an error fails the stream with SpeechError', () =>
    run(
      Effect.gen(function* () {
        const speech = yield* Speech
        const { fake } = yield* TestSpeech
        const fiber = yield* Stream.runCollect(speech.listen({ locale: 'de-DE' })).pipe(Effect.forkScoped)
        yield* tick
        expect(fake.options).toEqual({ locale: 'de-DE', onDevice: false })
        fake.fail('No speech was heard.')
        const exit = yield* Fiber.await(fiber)
        expect(failureOf(exit)).toEqual(new SpeechError({ message: 'No speech was heard.' }))
      }).pipe(Effect.provide(Speech.Test)),
    ))

  it('listen: a session the native side refuses to start is a SpeechError', () =>
    run(
      Effect.gen(function* () {
        const speech = yield* Speech
        const { fake } = yield* TestSpeech
        fake.permission = 'denied'
        const exit = yield* Stream.runCollect(speech.listen()).pipe(Effect.exit)
        expect(failureOf(exit)).toEqual(new SpeechError({ message: 'The app may not use the microphone.' }))
      }).pipe(Effect.provide(Speech.Test)),
    ))

  it('listen: interrupting the stream cancels the session, and nothing more is read', () =>
    run(
      Effect.gen(function* () {
        const speech = yield* Speech
        const { fake } = yield* TestSpeech
        const fiber = yield* Stream.runCollect(speech.listen()).pipe(Effect.forkScoped)
        yield* tick
        fake.hear('hello')
        yield* Fiber.interrupt(fiber)
        expect(fake.cancels).toBe(1)
        expect(fake.isListening).toBe(false)
      }).pipe(Effect.provide(Speech.Test)),
    ))

  it('stop: the native side stops listening, and the final transcript still comes', () =>
    run(
      Effect.gen(function* () {
        const speech = yield* Speech
        const { fake } = yield* TestSpeech
        const fiber = yield* Stream.runCollect(speech.listen()).pipe(Effect.forkScoped)
        yield* tick
        yield* speech.stop
        expect(fake.stops).toBe(1)
        fake.finish('done')
        expect([...(yield* Fiber.join(fiber))]).toEqual([{ text: 'done', isFinal: true }])
      }).pipe(Effect.provide(Speech.Test)),
    ))

  it('requestPermission answers what the phone says', () =>
    run(
      Effect.gen(function* () {
        const { fake } = yield* TestSpeech
        fake.permission = 'restricted'
        expect(yield* (yield* Speech).requestPermission).toBe('restricted')
      }).pipe(Effect.provide(Speech.Test)),
    ))
})

describe('Documents', () => {
  it('pick: waits for the person, and gives the file with its name, size and type', () =>
    run(
      Effect.gen(function* () {
        const documents = yield* Documents
        const { fake } = yield* TestDocuments
        const fiber = yield* documents.pick(['pdf']).pipe(Effect.forkScoped)
        yield* tick
        expect(fake.isOpen).toBe(true)
        expect(fake.asked).toEqual([['pdf']])
        fake.choose('Plan.pdf', 'application/pdf', new Uint8Array([37, 80, 68, 70]))
        const picked = yield* Fiber.join(fiber)
        expect(Option.getOrThrow(picked)).toEqual({
          name: 'Plan.pdf',
          size: 4,
          type: 'application/pdf',
          uri: 'file:///tmp/picked/Plan.pdf',
        })
      }).pipe(Effect.provide(Documents.Test)),
    ))

  it('pick: a cancel is None, not an error', () =>
    run(
      Effect.gen(function* () {
        const documents = yield* Documents
        const { fake } = yield* TestDocuments
        const fiber = yield* documents.pick().pipe(Effect.forkScoped)
        yield* tick
        expect(fake.asked).toEqual([['pdf', 'image', 'text']])
        fake.cancel()
        expect(Option.isNone(yield* Fiber.join(fiber))).toBe(true)
      }).pipe(Effect.provide(Documents.Test)),
    ))

  it('readBase64 and readBytes give the file for upload; a missing file is a DocumentError', () =>
    run(
      Effect.gen(function* () {
        const documents = yield* Documents
        const { fake } = yield* TestDocuments
        const fiber = yield* documents.pick(['text']).pipe(Effect.forkScoped)
        yield* tick
        fake.choose('note.txt', 'text/plain', new TextEncoder().encode('Hi!'))
        const picked = Option.getOrThrow(yield* Fiber.join(fiber))
        expect(yield* documents.readBase64(picked)).toBe('SGkh')
        expect([...(yield* documents.readBytes(picked))]).toEqual([72, 105, 33])
        const missing = yield* documents.readBase64({ ...picked, uri: 'file:///nowhere' }).pipe(Effect.flip)
        expect(missing).toBeInstanceOf(DocumentError)
      }).pipe(Effect.provide(Documents.Test)),
    ))
})

const preview = (photo: Photo | undefined, isAvailable = true): CameraPreview & { taken: number } => {
  const made = {
    isAvailable,
    taken: 0,
    takePhoto: () => {
      made.taken++
      return photo === undefined ? Promise.reject(new Error('no photo')) : Promise.resolve(photo)
    },
  }
  return made
}

describe('Camera', () => {
  const PHOTO: Photo = { uri: 'file:///tmp/photo-1.jpg', width: 3024, height: 4032 }

  it('takePhoto uses the preview on screen, and fails when none is', () =>
    run(
      Effect.gen(function* () {
        const camera = yield* Camera
        const before = yield* camera.takePhoto.pipe(Effect.flip)
        expect(before).toEqual(new CameraError({ message: 'No camera preview is on screen.' }))
        const view = preview(PHOTO)
        const scope = yield* Scope.make()
        yield* camera.attach(view).pipe(Scope.provide(scope))
        expect(yield* camera.takePhoto).toEqual(PHOTO)
        expect(view.taken).toBe(1)
        yield* Scope.close(scope, Exit.void)
        const after = yield* camera.takePhoto.pipe(Effect.flip)
        expect(after.message).toBe('No camera preview is on screen.')
      }).pipe(Effect.provide(Camera.Test)),
    ))

  it('takePhoto: no camera, or a failed capture, is a CameraError', () =>
    run(
      Effect.gen(function* () {
        const camera = yield* Camera
        yield* camera.attach(preview(PHOTO, false))
        expect((yield* camera.takePhoto.pipe(Effect.flip)).message).toBe('This device has no camera.')
        yield* camera.attach(preview(undefined))
        expect((yield* camera.takePhoto.pipe(Effect.flip)).message).toBe('no photo')
      }).pipe(Effect.provide(Camera.Test)),
    ))

  it('requestPermission asks once, then answers what the person said', () =>
    run(
      Effect.gen(function* () {
        const camera = yield* Camera
        const { fake } = yield* TestCamera
        fake.answer = 'denied'
        expect(yield* camera.requestPermission).toBe('denied')
        expect(yield* camera.requestPermission).toBe('denied')
        expect(fake.asks).toBe(1)
      }).pipe(Effect.provide(Camera.Test)),
    ))
})
