/**
 * Documents: the system's file picker as an Effect service.
 *
 * - `pick(kinds)` opens the picker and waits. It gives `Some(file)` with
 *   the file's name, size, MIME type and a local `file://` URL, or `None`
 *   when the person cancels.
 * - `readBase64(file)` and `readBytes(file)` read it on a background
 *   thread, for an upload.
 */
import { Context, Data, Effect, Layer, Option } from 'effect'
import { FakeDocumentPicker } from '../testing'
import type { DocumentKind, DocumentPickerApi, PickedDocument } from '../types'

export class DocumentError extends Data.TaggedError('DocumentError')<{ readonly message: string }> {}

export interface DocumentsShape {
  readonly pick: (kinds?: ReadonlyArray<DocumentKind>) => Effect.Effect<Option.Option<PickedDocument>, DocumentError>
  readonly readBase64: (file: PickedDocument) => Effect.Effect<string, DocumentError>
  readonly readBytes: (file: PickedDocument) => Effect.Effect<Uint8Array, DocumentError>
}

export class TestDocuments extends Context.Service<TestDocuments, { readonly fake: FakeDocumentPicker }>()(
  'nitro-system/TestDocuments',
) {
  static readonly layer: Layer.Layer<TestDocuments> = Layer.sync(TestDocuments, () => ({ fake: new FakeDocumentPicker() }))
}

export const ALL_KINDS: ReadonlyArray<DocumentKind> = ['pdf', 'image', 'text']

const fail = (cause: unknown) => new DocumentError({ message: cause instanceof Error ? cause.message : String(cause) })

const make = (picker: DocumentPickerApi): DocumentsShape => ({
  pick: (kinds = ALL_KINDS) =>
    Effect.tryPromise({
      try: () => picker.pick([...kinds]),
      catch: fail,
    }).pipe(Effect.map(picked => Option.fromUndefinedOr(picked[0]))),
  readBase64: file => Effect.tryPromise({ try: () => picker.readBase64(file.uri), catch: fail }),
  readBytes: file =>
    Effect.tryPromise({ try: () => picker.readBytes(file.uri), catch: fail }).pipe(Effect.map(buffer => new Uint8Array(buffer))),
})

export class Documents extends Context.Service<Documents, DocumentsShape>()('nitro-system/Documents') {
  static layer(make_: () => DocumentPickerApi): Layer.Layer<Documents> {
    return Layer.sync(Documents, () => make(make_()))
  }

  /** Over FakeDocumentPicker. Also provides TestDocuments. */
  static readonly Test: Layer.Layer<Documents | TestDocuments> = Layer.effect(
    Documents,
    Effect.map(Effect.service(TestDocuments), ({ fake }) => make(fake)),
  ).pipe(Layer.provideMerge(TestDocuments.layer))
}
