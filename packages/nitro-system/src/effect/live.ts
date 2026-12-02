/**
 * The layers over the native module. Kept apart from the rest so that
 * tests and the fakes never load nitro-core.
 *
 * A platform without a class (the camera has no Kotlin yet) gets a stand-in
 * that says it is not available, so the app still starts.
 */
import { NitroModules } from 'nitro-core'
import { Camera as NativeCamera } from '../specs/Camera.nitro'
import { DocumentPicker } from '../specs/DocumentPicker.nitro'
import { SpeechRecognizer } from '../specs/SpeechRecognizer.nitro'
import type { CameraApi, DocumentPickerApi, SpeechRecognizerApi } from '../types'
import { Camera } from './Camera'
import { Documents } from './Documents'
import { Speech } from './Speech'

const has = (name: string): boolean => NitroModules.hasHybridClass(`system.${name}`)

const missing = (what: string) => () => Promise.reject(new Error(`${what} is not built for this platform.`))

const noSpeech: SpeechRecognizerApi = {
  isAvailable: false,
  requestPermission: () => Promise.resolve('restricted'),
  start: () => {
    throw new Error('Speech recognition is not built for this platform.')
  },
  stop: () => {},
  cancel: () => {},
}

const noDocuments: DocumentPickerApi = {
  pick: missing('The document picker'),
  readBase64: missing('The document picker'),
  readBytes: missing('The document picker'),
}

const noCamera: CameraApi = { isAvailable: false, requestPermission: () => Promise.resolve('restricted') }

export const SpeechLive = Speech.layer(() => (has('SpeechRecognizer') ? new SpeechRecognizer() : noSpeech))
export const DocumentsLive = Documents.layer(() => (has('DocumentPicker') ? new DocumentPicker() : noDocuments))
export const CameraLive = Camera.layer(() => (has('Camera') ? new NativeCamera() : noCamera))
