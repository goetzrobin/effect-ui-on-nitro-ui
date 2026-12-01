/**
 * Plain types shared by the Nitro specs, the Effect services and the fakes.
 * Nitrogen reads them from the specs, so they stay simple: strings, numbers,
 * booleans, arrays, structs and string unions.
 */

/** Whether the person has let the app use a capability. */
export type Permission = 'granted' | 'denied' | 'restricted' | 'undetermined'

/** Call `remove()` to stop listening. Calling it again does nothing. */
export interface ListenerSubscription {
  remove: () => void
}

// SHEETS

/** `medium` and `large` are UIKit's own heights; `height` is a fixed height in points. */
export type SheetDetentKind = 'medium' | 'large' | 'height'

export interface SheetDetent {
  kind: SheetDetentKind
  /** Points, for `kind: 'height'`. */
  height?: number
}

export interface SheetOptions {
  /** The heights the sheet can rest at, lowest first. Empty means large only. */
  detents: SheetDetent[]
  /** The index in `detents` the sheet opens at. Default: the lowest. */
  initialDetentIndex?: number
  /** Show the grabber at the top edge. */
  grabberVisible: boolean
  /** The top corners' radius. Default: the system's. */
  cornerRadius?: number
  /** Whether a swipe down may close it. */
  dismissible: boolean
}

// CONTEXT MENUS

export interface ContextMenuAction {
  /** What comes back when the person picks it. */
  id: string
  title: string
  /** An SF Symbols name, such as `square.and.arrow.up`. */
  systemImage?: string
  /** Drawn in red. */
  destructive: boolean
}

// SPEECH TO TEXT

export interface SpeechOptions {
  /** A locale such as `en-US`. Default: the phone's. */
  locale?: string
  /** Ask for recognition on the phone only, with no network. Fails where the phone cannot. */
  onDevice: boolean
}

/** One transcript. Partial ones come as the person speaks; the final one ends the session. */
export interface SpeechResult {
  text: string
  isFinal: boolean
}

// DOCUMENTS

export type DocumentKind = 'pdf' | 'image' | 'text'

export interface PickedDocument {
  /** The file's name, such as `Plan.pdf`. */
  name: string
  /** Bytes. */
  size: number
  /** A MIME type, such as `application/pdf`. */
  type: string
  /** A `file://` URL to a copy the app may read. */
  uri: string
}

// CAMERA

export type CameraPosition = 'front' | 'back'

export interface Photo {
  /** A `file://` URL to a JPEG in the app's temporary folder. */
  uri: string
  width: number
  height: number
}
