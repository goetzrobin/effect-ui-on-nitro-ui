import { Android, iOS, type HybridObject } from 'nitro-core'
import type { DocumentKind, PickedDocument } from '../types'

export * from '#nitro/DocumentPicker'

/**
 * The system's file picker: UIDocumentPickerViewController on iOS,
 * ACTION_OPEN_DOCUMENT on Android. Each picked file is copied into the
 * app's temporary folder, so its `uri` stays readable after the picker
 * closes.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridDocumentPicker' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridDocumentPicker' } })
export declare class DocumentPicker extends HybridObject {
  public constructor()
  /** Resolves with the picked file, or an empty array when the person cancels. */
  pick(kinds: DocumentKind[]): Promise<PickedDocument[]>
  /** Reads a picked file on a background thread. */
  readBase64(uri: string): Promise<string>
  readBytes(uri: string): Promise<ArrayBuffer>
}
