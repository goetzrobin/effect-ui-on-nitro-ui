/**
 * System: the phone's own UI and hardware, one row each, from nitro-system.
 *
 * 1. Sheet: a UIKit sheet with three heights and a grabber. What is in it
 *    is part of this screen's tree: Add counts in the screen's Model.
 * 2. Context menu: long-press the card; the pick comes back as a Message.
 * 3. Speech to text: the transcript as it is heard, then the final one.
 * 4. Document: pick a PDF, image or text file; its name, size and type,
 *    then read it as base64, as an upload would.
 * 5. Camera: a live preview, Take photo and Flip. The simulator has no
 *    camera; the row says so.
 *
 * Each row shows its result as a line of text, so the screen can be
 * checked on the fake phone and read on a real one.
 */
import { Command, Component, Mount, Subscription, UiSchema } from '@effect/ui'
import { Effect, Layer, Option, Schema, Stream } from 'effect'
import { Camera, Documents, Speech } from 'nitro-system/effect'
import type { CameraPreview } from 'nitro-system/types'

import * as Nitro from '../src/Nitro.ts'
import * as Look from './look.ts'

/** The sheet's heights: a fixed 260 points, then UIKit's medium and large. */
export const SHEET_DETENTS: ReadonlyArray<Nitro.SheetDetent> = [260, 'medium', 'large']

export const CONTEXT_ACTIONS: ReadonlyArray<Nitro.ContextAction> = [
  { id: 'copy', title: 'Copy', systemImage: 'doc.on.doc' },
  { id: 'share', title: 'Share', systemImage: 'square.and.arrow.up' },
  { id: 'delete', title: 'Delete', systemImage: 'trash', destructive: true },
]

const Permission = Schema.Literals(['granted', 'denied', 'restricted', 'undetermined'])

const Picked = Schema.Struct({ name: Schema.String, size: Schema.Number, type: Schema.String, uri: Schema.String })

export const SystemMessage = UiSchema.TaggedEnum({
  // Sheet
  PressedOpenSheet: {},
  PressedCloseSheet: {},
  SwipedSheet: {},
  PressedSheetAdd: {},
  // Context menu
  ChoseAction: { id: Schema.String },
  // Speech
  PressedListen: {},
  GotMicrophone: { permission: Permission },
  Heard: { text: Schema.String, isFinal: Schema.Boolean },
  SpeechFailed: { message: Schema.String },
  // Documents
  PressedPick: {},
  PickedDocument: { picked: Schema.NullOr(Picked) },
  PickFailed: { message: Schema.String },
  PressedRead: {},
  ReadDocument: { characters: Schema.Number },
  // Camera
  CheckedCamera: { isAvailable: Schema.Boolean },
  GotCamera: { permission: Permission },
  PressedAllowCamera: {},
  PressedPhoto: {},
  TookPhoto: { name: Schema.String, width: Schema.Number, height: Schema.Number },
  PhotoFailed: { message: Schema.String },
  PressedFlip: {},
})
type SystemMessage = typeof SystemMessage.Type

// COMMANDS

const messageOf = (error: { readonly message: string }) => error.message

/** Asks for the microphone and speech recognition. */
export class AskMicrophone extends Command.Service<AskMicrophone>()('System/AskMicrophone', {
  success: Permission,
}) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(Speech), speech => () => speech.requestPermission))
}

/** Stops listening; the final transcript still comes through the listening Subscription. */
export class StopListening extends Command.Service<StopListening>()('System/StopListening', {}) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(Speech), speech => () => speech.stop))
}

/** Opens the picker. Answers the file, or None on a cancel. */
export class PickDocument extends Command.Service<PickDocument>()('System/PickDocument', {
  success: Schema.NullOr(Picked),
  error: Schema.String,
}) {
  static readonly layer = this.toLayer(
    Effect.map(Effect.service(Documents), documents => () =>
      documents.pick().pipe(
        Effect.map(Option.getOrNull),
        Effect.mapError(messageOf),
      )),
  )
}

/** Reads the picked file as base64, as an upload would. Answers how many characters that is. */
export class ReadDocument extends Command.Service<ReadDocument>()('System/ReadDocument', {
  args: { file: Picked },
  success: Schema.Number,
  error: Schema.String,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.service(Documents),
      documents =>
        ({ file }) =>
          documents.readBase64(file).pipe(
            Effect.map(text => text.length),
            Effect.mapError(messageOf),
          ),
    ),
  )
}

/** Whether this device has a camera. */
export class CheckCamera extends Command.Service<CheckCamera>()('System/CheckCamera', {
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(Camera), camera => () => camera.isAvailable))
}

/** Asks for the camera. */
export class AskCamera extends Command.Service<AskCamera>()('System/AskCamera', {
  success: Permission,
}) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(Camera), camera => () => camera.requestPermission))
}

/** Takes a photo with the preview on screen. */
export class TakePhoto extends Command.Service<TakePhoto>()('System/TakePhoto', {
  success: Schema.Struct({ uri: Schema.String, width: Schema.Number, height: Schema.Number }),
  error: Schema.String,
}) {
  static readonly layer = this.toLayer(
    Effect.map(Effect.service(Camera), camera => () => camera.takePhoto.pipe(Effect.mapError(messageOf))),
  )
}

/** What the System screen needs, given Speech, Documents and Camera. */
export const SystemCommands = Layer.mergeAll(
  AskMicrophone.layer,
  StopListening.layer,
  PickDocument.layer,
  ReadDocument.layer,
  CheckCamera.layer,
  AskCamera.layer,
  TakePhoto.layer,
)

// SUBSCRIPTIONS AND MOUNTS

/** One listening session per press of Listen. Leaving the screen interrupts it, which cancels it. */
const listening = (run: number) =>
  Subscription.make('System/listen', [run], () =>
    Stream.unwrap(
      Effect.map(Effect.service(Speech), speech =>
        speech.listen().pipe(
          Stream.map(heard => SystemMessage.Heard(heard)),
          Stream.catchTag('SpeechError', error => Stream.make(SystemMessage.SpeechFailed({ message: error.message }))),
        ),
      ),
    ),
  )

/** Gives the preview view to the Camera service while it is on screen, so Take photo can use it. */
const AttachCamera = Mount.make('System/attachCamera', {}, (node: Nitro.Node) =>
  Effect.gen(function* () {
    const view = (yield* Nitro.Host).viewOf(node)
    if (view === undefined || !('takePhoto' in view)) return Component.noop
    yield* (yield* Camera).attach(view as unknown as CameraPreview)
    return yield* Effect.never
  }),
)

// THE SCREEN

/** 1536 as "1.5 KB". */
export const fileSize = (bytes: number): string =>
  bytes < 1000 ? `${bytes} bytes` : bytes < 1_000_000 ? `${(bytes / 1000).toFixed(1)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`

const nameOf = (uri: string): string => uri.slice(uri.lastIndexOf('/') + 1)

const Listening = Schema.Literals(['idle', 'asking', 'listening', 'stopping'])

export const System = Nitro.component({
  name: 'System',
  props: Schema.Struct({ hasSheets: Schema.Boolean }),
  model: Schema.Struct({
    isSheetOpen: Schema.Boolean,
    sheetOpens: Schema.Number,
    sheetAdds: Schema.Number,
    sheetLine: Schema.String,
    chosen: Schema.String,
    listening: Listening,
    listenRun: Schema.Number,
    transcript: Schema.String,
    speechLine: Schema.String,
    picked: Schema.NullOr(Picked),
    documentLine: Schema.String,
    cameraAvailable: Schema.Boolean,
    cameraPermission: Permission,
    front: Schema.Boolean,
    photoLine: Schema.String,
  }),
  message: SystemMessage,
}).make({
  init: $ =>
    $.set({
      isSheetOpen: false,
      sheetOpens: 0,
      sheetAdds: 0,
      sheetLine: 'Closed.',
      chosen: '',
      listening: 'idle' as const,
      listenRun: 0,
      transcript: '',
      speechLine: 'Press Listen and speak.',
      picked: null,
      documentLine: 'No file yet.',
      cameraAvailable: false,
      cameraPermission: 'undetermined' as const,
      front: false,
      photoLine: 'No photo yet.',
    }).run(CheckCamera.make().pipe(Command.map(isAvailable => SystemMessage.CheckedCamera({ isAvailable })))),
  update: {
    PressedOpenSheet: $ =>
      $.evolve({ isSheetOpen: true, sheetOpens: n => n + 1, sheetLine: 'Open.' }),
    PressedCloseSheet: $ => $.evolve({ isSheetOpen: false, sheetLine: 'Closed with its button.' }),
    SwipedSheet: $ => $.evolve({ isSheetOpen: false, sheetLine: 'Swiped away.' }),
    PressedSheetAdd: $ => $.evolve({ sheetAdds: n => n + 1 }),

    ChoseAction: ($, { id }) => $.evolve({ chosen: () => id }),

    PressedListen: $ =>
      $.model.listening === 'listening'
        ? $.evolve({ listening: 'stopping' as const }).run(StopListening.make().pipe(Command.asNoop))
        : $.model.listening !== 'idle'
          ? $.model
          : $.evolve({ listening: 'asking' as const, speechLine: 'Asking for the microphone.' }).run(
              AskMicrophone.make().pipe(Command.map(permission => SystemMessage.GotMicrophone({ permission }))),
            ),
    GotMicrophone: ($, { permission }) =>
      permission === 'granted'
        ? $.evolve({ listening: 'listening' as const, listenRun: n => n + 1, transcript: '', speechLine: 'Listening.' })
        : $.evolve({ listening: 'idle' as const, speechLine: `The microphone is ${permission}.` }),
    Heard: ($, { text, isFinal }) =>
      isFinal
        ? $.evolve({ listening: 'idle' as const, transcript: () => text, speechLine: 'Done.' })
        : $.evolve({ transcript: () => text }),
    SpeechFailed: ($, { message }) => $.evolve({ listening: 'idle' as const, speechLine: () => message }),

    PressedPick: $ =>
      $.evolve({ documentLine: 'Picking.' }).run(
        PickDocument.make().pipe(
          Command.match({
            onSuccess: picked => SystemMessage.PickedDocument({ picked }),
            onFailure: message => SystemMessage.PickFailed({ message }),
          }),
        ),
      ),
    PickedDocument: ($, { picked }) =>
      picked === null
        ? $.evolve({ documentLine: 'Cancelled.' })
        : $.evolve({ picked: () => picked, documentLine: () => `${picked.name}, ${fileSize(picked.size)}, ${picked.type}.` }),
    PickFailed: ($, { message }) => $.evolve({ documentLine: () => message }),
    PressedRead: $ =>
      $.model.picked === null
        ? $.model
        : $.evolve({ documentLine: 'Reading.' }).run(
            ReadDocument.make({ file: $.model.picked }).pipe(
              Command.match({
                onSuccess: characters => SystemMessage.ReadDocument({ characters }),
                onFailure: message => SystemMessage.PickFailed({ message }),
              }),
            ),
          ),
    ReadDocument: ($, { characters }) => {
      const file = $.model.picked
      return file === null
        ? $.model
        : $.evolve({ documentLine: () => `${file.name}, ${fileSize(file.size)}, read as ${characters} base64 characters.` })
    },

    CheckedCamera: ($, { isAvailable }) =>
      $.evolve({
        cameraAvailable: () => isAvailable,
        photoLine: () => (isAvailable ? 'No photo yet.' : 'No camera here. The simulator has none.'),
      }),
    PressedAllowCamera: $ => $.run(AskCamera.make().pipe(Command.map(permission => SystemMessage.GotCamera({ permission })))),
    GotCamera: ($, { permission }) =>
      permission === 'granted'
        ? $.evolve({ cameraPermission: () => permission })
        : $.evolve({ cameraPermission: () => permission, photoLine: () => `The camera is ${permission}.` }),
    PressedPhoto: $ =>
      $.evolve({ photoLine: 'Taking a photo.' }).run(
        TakePhoto.make().pipe(
          Command.match({
            onSuccess: photo => SystemMessage.TookPhoto({ name: nameOf(photo.uri), width: photo.width, height: photo.height }),
            onFailure: message => SystemMessage.PhotoFailed({ message }),
          }),
        ),
      ),
    TookPhoto: ($, { name, width, height }) => $.evolve({ photoLine: () => `${name}, ${width} by ${height}.` }),
    PhotoFailed: ($, { message }) => $.evolve({ photoLine: () => message }),
    PressedFlip: $ => $.evolve({ front: front => !front }),
  },
  subscriptions: ({ model }) => [model.listening === 'listening' || model.listening === 'stopping' ? listening(model.listenRun) : false],
  view: (h, model) => {
    const row = h.view.layout({ flexDirection: 'row', gap: 8, flexWrap: 'wrap' })
    const section = (id: string, title: string, what: string, ...rest: ReadonlyArray<any>) =>
      h.view.testId(`system-row-${id}`).layout(Look.pad).children(
        h.text.style({ ...Look.label, fontWeight: 'semibold' }).children(title),
        h.text.style(Look.small).children(what),
        ...rest,
      )
    const line = (id: string, text: string) => h.text.testId(id).style(Look.label).children(text)

    const sheet =
      model.isSheetOpen &&
      h.sheet
        .testId('system-sheet')
        .set({ detents: SHEET_DETENTS, grabber: true })
        .on('dismiss', SystemMessage.SwipedSheet())
        .children(
          h.view.layout({ padding: 24, gap: 12 }).children(
            h.text.style(Look.title).children('A sheet'),
            h.text
              .style(Look.small)
              .children('Drawn by the same Effect UI tree as the screen behind it. Drag it to 260 points, half or full height.'),
            h.text.testId('system-sheet-count').style(Look.label).children(`Added ${model.sheetAdds}.`),
            row.children(
              Look.button(h, 'system-sheet-add', 'Add one', SystemMessage.PressedSheetAdd()),
              Look.button(h, 'system-sheet-close', 'Close', SystemMessage.PressedCloseSheet()),
            ),
          ),
        )

    return h.scrollView.testId('system').children(
      section(
        'sheets',
        'Sheet',
        'A native sheet with three heights and a grabber.',
        h.props.hasSheets
          ? row.children(Look.button(h, 'system-open-sheet', 'Open sheet', SystemMessage.PressedOpenSheet()))
          : false,
        line(
          'system-sheet-line',
          h.props.hasSheets
            ? `${model.sheetLine} Opened ${model.sheetOpens} ${model.sheetOpens === 1 ? 'time' : 'times'}. Added ${model.sheetAdds}.`
            : 'Sheets need nitro-system, on iOS.',
        ),
        h.props.hasSheets ? sheet : false,
      ),
      Look.rule(h),
      section(
        'menu',
        'Context menu',
        'Long-press the card.',
        h.view
          .testId('system-card')
          .layout({ padding: 16, borderWidth: 1 })
          .style({ background: Look.WASH, borderColor: Look.LINE, cornerRadius: 12, cornerCurve: 'continuous' })
          .contextMenu(CONTEXT_ACTIONS)
          .on('contextAction', ({ id }) => SystemMessage.ChoseAction({ id }))
          .children(h.text.style(Look.label).children('Training plan, week 12')),
        line(
          'system-menu-line',
          model.chosen === ''
            ? 'Nothing picked yet.'
            : `Picked ${CONTEXT_ACTIONS.find(each => each.id === model.chosen)?.title ?? model.chosen}.`,
        ),
      ),
      Look.rule(h),
      section(
        'speech',
        'Speech to text',
        'Partial words as you speak, then the final text.',
        row.children(
          Look.button(
            h,
            'system-listen',
            model.listening === 'listening' ? 'Stop' : 'Listen',
            SystemMessage.PressedListen(),
            model.listening === 'listening',
          ),
        ),
        line('system-transcript', model.transcript === '' ? ' ' : model.transcript),
        h.text.testId('system-speech-line').style(Look.small).children(model.speechLine),
      ),
      Look.rule(h),
      section(
        'documents',
        'Document',
        'A PDF, image or text file, read as base64 for an upload.',
        row.children(
          Look.button(h, 'system-pick', 'Pick a file', SystemMessage.PressedPick()),
          model.picked !== null ? Look.button(h, 'system-read', 'Read it', SystemMessage.PressedRead()) : false,
        ),
        line('system-document-line', model.documentLine),
      ),
      Look.rule(h),
      section(
        'camera',
        'Camera',
        'A live preview. Take photo writes a JPEG.',
        h.camera
          .testId('system-camera')
          .layout({ height: 220 })
          .style({ background: Look.WASH, cornerRadius: 12, cornerCurve: 'continuous' })
          .set({ cameraPosition: model.front ? 'front' : 'back' })
          .onMount(AttachCamera()),
        row.children(
          model.cameraPermission === 'granted'
            ? Look.button(h, 'system-photo', 'Take photo', SystemMessage.PressedPhoto())
            : Look.button(h, 'system-allow-camera', 'Allow camera', SystemMessage.PressedAllowCamera()),
          Look.button(h, 'system-flip', model.front ? 'Front' : 'Back', SystemMessage.PressedFlip()),
        ),
        line('system-photo-line', model.photoLine),
      ),
    )
  },
})
