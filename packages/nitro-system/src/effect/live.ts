/**
 * The layers over the native module. Kept apart from the rest so that
 * tests and the fakes never load nitro-core.
 */
import { Camera as NativeCamera } from '../specs/Camera.nitro'
import { DocumentPicker } from '../specs/DocumentPicker.nitro'
import { SpeechRecognizer } from '../specs/SpeechRecognizer.nitro'
import { Camera } from './Camera'
import { Documents } from './Documents'
import { Speech } from './Speech'

export const SpeechLive = Speech.layer(() => new SpeechRecognizer())
export const DocumentsLive = Documents.layer(() => new DocumentPicker())
export const CameraLive = Camera.layer(() => new NativeCamera())
