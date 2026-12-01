import { iOS, type HybridObject } from 'nitro-core'
import { View } from 'nitro-ui-renderer/hybrids'
import type { CameraPosition, Permission, Photo } from '../types'

export * from '#nitro/Camera'
export * from '#nitro/CameraView'

/** The camera's permission, and whether this device has a camera at all (the simulator has none). */
@iOS({ language: 'swift', implementation: { className: 'HybridCamera' } })
export declare class Camera extends HybridObject {
  public constructor()
  readonly isAvailable: boolean
  requestPermission(): Promise<Permission>
}

/**
 * A live camera preview (AVCaptureVideoPreviewLayer) the host places like
 * any other view. It runs its capture session while it is in a window.
 * Where there is no camera it draws a grey box that says so.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridCameraView' } })
export declare class CameraView extends View {
  public constructor()
  position: CameraPosition
  readonly isAvailable: boolean
  /** Takes a photo with the running session and writes it as a JPEG. */
  takePhoto(): Promise<Photo>
}
