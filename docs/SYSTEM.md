# System UI: sheets, context menus, speech, documents, camera

`packages/nitro-system` is a Nitro module with five native capabilities an
app needs and Nitro UI does not have. The playground's System screen has a
row for each. Everything here was written on Linux: the TypeScript is
tested on the fake phone, and none of the Swift or Kotlin has been compiled
(see [Not verified](#not-verified)).

| Capability | How a screen uses it | Native API | iOS | Android |
|---|---|---|---|---|
| Sheet | `h.sheet` element | `UISheetPresentationController` | yes | no |
| Context menu | `.contextMenu([...])` on any element | `UIContextMenuInteraction` | yes | no |
| Speech to text | `Speech` service | `SFSpeechRecognizer`, `AVAudioEngine` | yes | `android.speech.SpeechRecognizer` |
| Document picking | `Documents` service | `UIDocumentPickerViewController` | yes | `ACTION_OPEN_DOCUMENT` |
| Camera | `h.camera` element and `Camera` service | `AVCaptureSession`, `AVCaptureVideoPreviewLayer`, `AVCapturePhotoOutput` | yes | no |

## What Nitro UI already had

Read in Nitro UI 0.2.0 (`/home/claude/repos/nui/src`).

- `ViewController` (`nitro-ui-renderer/src/specs/ViewController.nitro.ts`)
  has `present(other, animated, completion)` and `dismiss(...)`, a root
  `view`, and size and safe-area listeners. It has no sheet options: no
  detents, no grabber, no dismiss callback.
- `nitro-ui-navigation` shows a screen as a sheet with detents, a grabber
  and corner radius (`presentation: 'modal'`, `sheetAllowedDetents`, ...),
  but only as a screen pushed on its `NavigationStack`, and it is built for
  the React host. Its Swift (`HybridNavigationStack.present`,
  `HybridNavigationScreen.applySheetOptions`, `ModalPresentationDelegate`)
  is the model for ours.
- There is no context menu, speech, document picker or camera anywhere in
  Nitro UI.

So nitro-system adds a `SheetPresenter` that takes Nitro UI's own
`ViewController` and presents it with sheet options, and everything else is
new.

## How the app picks it up

The same way as `nitro-note-index`: the app depends on `nitro-system`
(`workspace:*`), the Nitro UI CLI finds its `nitro.json` (`environment:
bare`), runs Nitrogen on `src/specs/*.nitro.ts`, and links `Package.swift`
as `.nitro/native/app-nitrosystem`. `Package.swift` is the note index's,
plus a dependency on `NitroUIRenderer` (as `nitro-ui-glass` has), because
the specs take Nitro UI's `View` and `ViewController` and `CameraView`
extends `View`. The generated bindings are checked in;
`cd packages/nitro-system && bun run specs` makes them again.

`nitro-ui prepare` reports six app modules with Chat's scrolling: the
note index, Liquid Glass, the shader view, nitro-system, nitro-fluid and
nitro-chat-scroll; three
on the System branch alone. This was checked on Linux, where prepare runs
Nitrogen and links the Swift package without building it.

The host (`effect-ui-nitro`) never imports nitro-system. `natives.ts`
looks its classes up by name (`system.SheetPresenter`, `system.ContextMenu`,
`system.CameraView`) with `NitroModules.getHybridClass`, as it does for
Liquid Glass. Without them a sheet throws a clear error, a context menu is
left off, and the camera is a plain view.

## Sheets

```ts
model.isSheetOpen &&
  h.sheet
    .set({ detents: [260, 'medium', 'large'], grabber: true })
    .on('dismiss', Message.SwipedSheet())
    .children(/* any elements */)
```

- `detents`: `'medium'`, `'large'` or a height in points, lowest first.
  Also `initialDetent` (an index), `grabber` (default true), `cornerRadius`
  and `dismissible` (default true).
- The sheet is an element in the screen's own tree. Its view is the root
  view of a Nitro UI `ViewController`; the host never puts that view inside
  another view, and lays its subtree out on its own at the sheet's size,
  again whenever the sheet changes height. So the content is ordinary
  Effect UI: a press inside the sheet is a Message to the same component,
  and no second program or second Model is needed.
- Putting the element in the view presents the sheet. Taking it out
  dismisses it and unmounts its subtree. New options for an open sheet are
  sent as an update, animated.
- A swipe down sends `dismiss`. The Model should close the sheet then; the
  host does not dismiss it a second time.

The first plan was to mount a second Effect UI root into the sheet's view
(`NitroHost.mountEffect` with another `rootView`). That works, but the
sheet's Messages would go to another program. Making the sheet an element
of the same tree is simpler and was possible, so no host-drawn fallback was
needed.

Swift: `ios/HybridSheetPresenter.swift`. `.pageSheet`, `.medium()`,
`.large()` and `.custom(identifier:resolver:)` detents (iOS 16), a
`UIAdaptivePresentationControllerDelegate` for the swipe, presented from
the top view controller of the key window.

## Context menus

```ts
h.view
  .contextMenu([
    { id: 'copy', title: 'Copy', systemImage: 'doc.on.doc' },
    { id: 'delete', title: 'Delete', systemImage: 'trash', destructive: true },
  ])
  .on('contextAction', ({ id }) => Message.Chose({ id }))
```

- A long press shows the menu. The pick is a `contextAction` event with the
  action's id. An empty list takes the menu off. The host only replaces the
  menu when the actions change, and removes it when the view goes away.
- Swift: `ios/HybridContextMenu.swift` adds a `UIContextMenuInteraction`
  whose delegate builds a `UIMenu` of `UIAction`s (`UIImage(systemName:)`,
  `.destructive`). It turns on `isUserInteractionEnabled`, since a label
  takes no touches by default.

## Speech to text

```ts
interface SpeechShape {
  isAvailable: Effect<boolean>
  requestPermission: Effect<Permission> // 'granted' | 'denied' | 'restricted' | 'undetermined'
  listen: (options?: { locale?: string; onDevice?: boolean }) => Stream<SpeechResult, SpeechError>
  stop: Effect<void>
}
// SpeechResult: { text: string; isFinal: boolean }
```

- `listen` is a Stream: partial transcripts as the person speaks, then the
  final one, then it ends. An error fails it with `SpeechError`.
  Interrupting it, for example by leaving the screen, cancels the session
  on the phone. `stop` stops listening; the final transcript still comes.
- The System screen reads it in a Subscription keyed on each press of
  Listen.
- iOS: `ios/HybridSpeechRecognizer.swift`, after Apple's "Recognizing
  speech in live audio" sample: an `AVAudioEngine` input tap feeds an
  `SFSpeechAudioBufferRecognitionRequest` with partial results. The audio
  session is `.record`. Permission asks `SFSpeechRecognizer` first, then
  the microphone.
- Android: `HybridSpeechRecognizer.kt` uses `SpeechRecognizer` with
  `EXTRA_PARTIAL_RESULTS`, and asks for `RECORD_AUDIO` through the
  Activity's `activityResultRegistry`.

## Document picking

```ts
interface DocumentsShape {
  pick: (kinds?: ReadonlyArray<'pdf' | 'image' | 'text'>) => Effect<Option<PickedDocument>, DocumentError>
  readBase64: (file: PickedDocument) => Effect<string, DocumentError>
  readBytes: (file: PickedDocument) => Effect<Uint8Array, DocumentError>
}
// PickedDocument: { name, size (bytes), type (MIME), uri (file://) }
```

- A cancel is `None`, not an error.
- The picked file is copied into the app's temporary folder (iOS) or cache
  folder (Android), so its URL stays readable after the picker closes.
  Reading happens on a background thread.
- iOS: `UIDocumentPickerViewController(forOpeningContentTypes:asCopy: true)`
  with `UTType.pdf`, `.image`, `.text`. `asCopy` means no security-scoped
  access is needed. No permission is asked.
- Android: `ActivityResultContracts.OpenDocument` with `application/pdf`,
  `image/*`, `text/*`, then the name from `OpenableColumns`.

## Camera

```ts
h.camera.layout({ height: 220 }).set({ cameraPosition: 'back' }).onMount(AttachCamera())

interface CameraShape {
  isAvailable: Effect<boolean> // false on the simulator
  requestPermission: Effect<Permission>
  attach: (preview: CameraPreview) => Effect<void, never, Scope>
  takePhoto: Effect<Photo, CameraError> // Photo: { uri, width, height }
}
```

- `h.camera` is a native view, `CameraView`, which extends Nitro UI's
  `View` the way Liquid Glass does. Its layer is an
  `AVCaptureVideoPreviewLayer`. Its session runs while the view is in a
  window and starts as soon as the person allows the camera.
- A Mount on the element calls `attach(view)` for as long as it is mounted,
  and `takePhoto` uses the preview attached last. A screen never holds the
  native view.
- `takePhoto` writes a JPEG to the temporary folder with
  `AVCapturePhotoOutput`.
- Where there is no camera, the view draws a grey box that says "No camera
  on this device", and the System screen's row says so too.
- Android has no camera yet. The live layer gives a stand-in that says it is
  not available, and the element is a plain view.

## Permissions

| Key | Why |
|---|---|
| `NSMicrophoneUsageDescription` | speech to text |
| `NSSpeechRecognitionUsageDescription` | speech to text |
| `NSCameraUsageDescription` | the camera |
| `NSPhotoLibraryUsageDescription` | picking an image (the document picker itself needs none, but a photo picker added later would) |

Nitro UI's iOS template has no place for app keys, and `app/ios` is not in
the repository: `bun run native` makes it from the template
(`nitro-ui-cli/src/initializeIOS.ts` copies `nitro-ui-cli/ios` and fills in
the name). So `app/scripts/usage-strings.ts` runs right after it, in
`bun run native`, and adds any of the four keys that is missing to
`app/ios/NitroUI/Info.plist`. It also adds `RECORD_AUDIO` and `CAMERA` to
`app/android/app/src/main/AndroidManifest.xml`. For an `ios/` made before
this change, run `bun scripts/usage-strings.ts` once from `app/`.

## Tests

| What | Where |
|---|---|
| `h.sheet`, `.contextMenu`, `h.camera` in the host: 12 tests | `packages/effect-ui-nitro/test/system.test.ts` |
| The System screen, row by row, on the fakes: 11 tests | `packages/effect-ui-nitro/test/playground.test.ts` |
| `Speech`, `Documents`, `Camera` over their fakes: 12 tests | `packages/nitro-system/test/effect.test.ts` |
| The real bundle, pressing through the System screen | `cd app && bun run bundle && bun run smoke` |

The host tests were written first and failed before the host had sheets,
menus or cameras. Where tests passed at once, a defect was put in on
purpose and each went red: a sheet attached to its parent's view, the
dismiss callback not marking the sheet closed, a removed view keeping its
menu, sheet options not sent to an open sheet, the speech stream always
cancelling or never cancelling, an error ending the stream instead of
failing it, the picker's default kinds dropped, a preview never detached, a
missing camera not checked, the listening Subscription dropped while
stopping, the camera Mount doing nothing, and the sheet's `dismiss` handler
removed.

The fake phone has sheets (`phone.sheets`, `swipeDown()`, `resize(h)`),
context menus (`phone.chooseContextAction(view, id)`) and camera views
(`makeFakePhone({ camera: true })`, `phone.photos`). nitro-system's fakes
are `FakeSpeechRecognizer` (`hear`, `finish`, `fail`),
`FakeDocumentPicker` (`choose`, `cancel`) and `FakeCamera`, behind
`Speech.Test`, `Documents.Test` and `Camera.Test`.

## Not verified

No Swift or Kotlin toolchain was available. Every one of these files was
written against Nitro UI's own code and Apple's and Google's documented
APIs, and has never been compiled or run:

- `packages/nitro-system/Package.swift`
- `packages/nitro-system/ios/Presenting.swift`
- `packages/nitro-system/ios/HybridSheetPresenter.swift`
- `packages/nitro-system/ios/HybridContextMenu.swift`
- `packages/nitro-system/ios/HybridSpeechRecognizer.swift`
- `packages/nitro-system/ios/HybridDocumentPicker.swift`
- `packages/nitro-system/ios/HybridCamera.swift`
- `packages/nitro-system/android/src/main/java/com/margelo/nitro/system/HybridSpeechRecognizer.kt`
- `packages/nitro-system/android/src/main/java/com/margelo/nitro/system/HybridDocumentPicker.kt`

What needs a Mac, and then a phone:

- Building the module at all: the Swift calls into `NitroUIRenderer`
  (`HybridViewControllerSpec.viewController`, `HybridViewSpec.view`,
  `UIErrorHandler`, `LayoutNode`) were read from its source, not compiled.
- Whether a sheet's content is sized right: the host lays it out at the
  controller view's frame, and again when Nitro UI's size listener fires.
  The bottom safe area is not added.
- Speech, the camera and photos need a real iPhone: the simulator has no
  camera, and speech in the simulator is unreliable.
- The Kotlin uses `com.margelo.nitro.renderer.AndroidHost` for the
  Activity. Whether an app module may depend on the renderer's Kotlin in
  the CLI's Android build was not checked. Android was not built.
