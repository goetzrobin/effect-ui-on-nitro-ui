/**
 * Camera: permission, availability and taking a photo, as an Effect service.
 *
 * The preview is a view on screen (`h.camera` in effect-ui-nitro). A
 * Mount on it calls `attach(view)` for as long as it is mounted, and
 * `takePhoto` uses the preview attached last. So a screen never holds the
 * native view itself.
 */
import { Context, Data, Effect, Layer, Ref, type Scope } from 'effect'
import { FakeCamera } from '../testing'
import type { CameraApi, CameraPreview, Permission, Photo } from '../types'

export class CameraError extends Data.TaggedError('CameraError')<{ readonly message: string }> {}

export interface CameraShape {
  readonly isAvailable: Effect.Effect<boolean>
  readonly requestPermission: Effect.Effect<Permission>
  /** Makes `preview` the one `takePhoto` uses, until the scope closes. */
  readonly attach: (preview: CameraPreview) => Effect.Effect<void, never, Scope.Scope>
  readonly takePhoto: Effect.Effect<Photo, CameraError>
}

export class TestCamera extends Context.Service<TestCamera, { readonly fake: FakeCamera }>()('nitro-system/TestCamera') {
  static readonly layer: Layer.Layer<TestCamera> = Layer.sync(TestCamera, () => ({ fake: new FakeCamera() }))
}

const make = (camera: CameraApi): Effect.Effect<CameraShape> =>
  Effect.gen(function* () {
    /** Attached previews, newest last. */
    const previews = yield* Ref.make<ReadonlyArray<CameraPreview>>([])
    return {
      isAvailable: Effect.sync(() => camera.isAvailable),
      requestPermission: Effect.promise(() => camera.requestPermission()),
      attach: preview =>
        Effect.acquireRelease(Ref.update(previews, all => [...all, preview]), () =>
          Ref.update(previews, all => all.filter(each => each !== preview)),
        ),
      takePhoto: Effect.gen(function* () {
        const preview = (yield* Ref.get(previews)).at(-1)
        if (preview === undefined) return yield* new CameraError({ message: 'No camera preview is on screen.' })
        if (!preview.isAvailable) return yield* new CameraError({ message: 'This device has no camera.' })
        return yield* Effect.tryPromise({
          try: () => preview.takePhoto(),
          catch: cause => new CameraError({ message: cause instanceof Error ? cause.message : String(cause) }),
        })
      }),
    }
  })

export class Camera extends Context.Service<Camera, CameraShape>()('nitro-system/Camera') {
  static layer(make_: () => CameraApi): Layer.Layer<Camera> {
    return Layer.effect(Camera, Effect.flatMap(Effect.sync(make_), make))
  }

  /** Over FakeCamera. Also provides TestCamera. */
  static readonly Test: Layer.Layer<Camera | TestCamera> = Layer.effect(
    Camera,
    Effect.flatMap(Effect.service(TestCamera), ({ fake }) => make(fake)),
  ).pipe(Layer.provideMerge(TestCamera.layer))
}
