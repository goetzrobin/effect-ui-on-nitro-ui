# Morning note: the four branches in one app

The branch `feat/all` holds Chat, Fluid, System and Shaders merged into
one app, plus the links between them. All checks that run without a Mac
pass. Nothing new has been built in Xcode or run on a phone yet. The
branch is only on the Linux machine: it was not pushed.

## What is in the app now

The menu, in order:

- **Chat**: ask a question and the reply streams in as formatted text. Mic
  turns speech into text in the field, `+` attaches a file, and a long
  press on a message offers Select and Reply.
- **Fluid**: throw a card, catch it in the air, flip a card, flick a sheet.
- **Breathing**: a glowing circle that grows and shrinks to a breathing
  pattern.
- **Tracking**: a game: follow a few marked dots as they move, then tap
  them.
- **System**: a pull-up sheet, a long-press menu, speech to text, a file
  picker and the camera.
- **Counter**: a number and three buttons.
- **Typing**: a text field that echoes what you type.
- **Native list**: a long feed of posts to scroll fast.
- **Touch**: press and drag a tile.
- **Frame budget**: builds many rows in three ways, to see which keeps
  the screen smooth.
- **Search**: searches 200,000 notes, on the phone's main thread or off
  it.
- **Glass**: Liquid Glass over stripes (iOS 26 and later).
- **Shaders**: the thinking bar and a grain panel drawn by the graphics
  chip.

## Build it on a Mac

First the branch has to reach the Mac: push `feat/all` from the Linux
machine (I did not push), then on the Mac:

```sh
git fetch
git checkout feat/all
bun install
cd app
bun run native
```

`bun run native` should end with
`Prepared EuiNitro: resolved framework sources and 7 app modules.`
It keeps an `ios/` folder that is already there and adds the microphone,
speech, camera and photo permission texts to it.

Simulator, from `app/`:

```sh
bun run start
```

Then press `i` in that window. Press `r` there to reload after a change.

Release build on the simulator (closer to a phone's speed), with the
simulator's id from `xcrun simctl list devices available`:

```sh
bun run ios --device <id> --release
```

On your iPhone:

1. `open ios/NitroUI.xcodeproj`
2. Click the `NitroUI` target, then Signing & Capabilities, and choose
   your team. If Xcode says the bundle identifier `com.example.euinitro`
   is taken, change it to something of your own.
3. Product > Scheme > Edit Scheme > Run > Build Configuration: `Release`.
4. Choose your iPhone at the top and press Run.

## What needs a real phone

- The camera on the System screen. The simulator has none.
- Speech: Mic in Chat and Listen on the System screen. Speech in the
  simulator is unreliable.
- How the drags on Fluid and the dots on Tracking feel at 120 frames a
  second.

## Native code that has never been compiled

There was no Swift, Kotlin or Metal toolchain on the Linux machine. These
files were written from the libraries' source and Apple's and Google's
documents, and have never been built. Each package also has files that
Nitrogen generated, which have not been built either.

`packages/nitro-shader-view` (Metal and AGSL are text inside
`ShaderSources`; they compile when the app runs):

- `Package.swift`
- `ios/HybridShaderView.swift`
- `ios/ShaderClock.swift`
- `ios/ShaderSources.swift` (the Metal shaders)
- `ios/ShaderSurface.swift`
- `android/src/main/java/com/margelo/nitro/shader/HybridShaderView.kt`
- `android/src/main/java/com/margelo/nitro/shader/ShaderClock.kt`
- `android/src/main/java/com/margelo/nitro/shader/ShaderSources.kt` (the AGSL shaders)
- `android/src/main/java/com/margelo/nitro/shader/ShaderSurface.kt`
- 28 generated files in `nitrogen/generated`

`packages/nitro-system`:

- `Package.swift`
- `ios/Presenting.swift`
- `ios/HybridSheetPresenter.swift`
- `ios/HybridContextMenu.swift`
- `ios/HybridSpeechRecognizer.swift`
- `ios/HybridDocumentPicker.swift`
- `ios/HybridCamera.swift`
- `android/src/main/java/com/margelo/nitro/system/HybridSpeechRecognizer.kt`
- `android/src/main/java/com/margelo/nitro/system/HybridDocumentPicker.kt`
- 125 generated files in `nitrogen/generated`

`packages/nitro-fluid`:

- `Package.swift`
- `ios/HybridFluid.swift`
- `ios/FluidSpringCurve.swift`
- `android/src/main/java/com/margelo/nitro/fluid/HybridFluid.kt`
- 39 generated files in `nitrogen/generated`

`packages/nitro-chat-scroll` (Chat's scrolling and keyboard, see
[CHAT.md](CHAT.md#scrolling-and-the-keyboard)):

- `Package.swift`
- `ios/HybridChatScroll.swift`
- `ios/ChatScrollController.swift`
- `ios/ChatScrollMath.swift`
- `android/src/main/java/com/margelo/nitro/chatscroll/HybridChatScroll.kt` (a stub)
- 46 generated files in `nitrogen/generated`

The note index and Liquid Glass have been built before, on the simulator.

## The five biggest risks

1. **The build fails.** About 20 hand-written Swift and Kotlin files and
   about 190 generated ones have never been compiled, and all three new
   packages are built into the same app. One error in any of them stops
   the whole build.
2. **A blank thinking bar.** The Metal shaders compile only when the app
   runs. If one has an error, the view stays blank instead of crashing.
   Chat's thinking bar, the Breathing circle and the Shaders screen would
   then show nothing where something should move.
3. **Long press on a Chat message.** The system menu (Select, Reply) sits
   on a row inside the native list, next to the row's own touch handling.
   On a phone the menu may not open, or a drag that starts on a message
   may not scroll the list.
4. **The parts of the screen handled by the phone.** Sheets, the keyboard
   lifting the Chat composer, and the Fluid springs all depend on how
   UIKit behaves. They have only been checked against a fake phone. The
   Fluid flip card's 3D turn is the least certain.
5. **Speech and the camera.** They need permission texts in the app's
   settings file. `bun run native` adds them. If they were missing, iOS
   would close the app the first time Mic, Listen or the camera is used.

## Choices I made overnight

- **Long press in Chat.** The Chat screen selected a message when a
  finger rested on it for half a second; the System branch's menu also
  opens on a long press. Both at once would select the message and open
  the menu. Where the menu exists (iOS), the menu wins and holds Select
  and Reply; where it does not (Android today), holding still selects.
- **Attached files.** Only the file's name and size go with the message,
  as a last line such as `Attached: Plan.pdf (1.5 KB)`. The file itself is
  not uploaded. The fake server's reply starts by naming the file.
- **Mic.** The words heard go after anything already typed. The final
  text stays in the field until you press Send. Pressing Send while
  listening stops listening.
- **Thinking bar.** Chat uses the shader bar whenever the shader view is
  in the app, including the simpler drawing on older Android phones. The
  three dots are only used without it.
- **Menu order.** Chat, Fluid, Breathing, Tracking, System, then the first
  seven screens, then Shaders.

## What to report back

1. Did `bun run native` say `7 app modules`?
2. Did Xcode build? If not, copy the first red error: the file name, the
   line number and the message.
3. For each screen in the menu: opens, works, looks wrong, or crashes.
4. In Chat:
   - Is there a moving bar with the word `Thinking` before the reply?
   - Does Mic put your words in the field?
   - Does `+` open the file picker and show the file above the field?
   - Does a long press on a message show Select and Reply?
   - Does the list still scroll when you start a drag on a message?
5. A screen recording of anything that looks wrong, especially the Fluid
   flip card and the Breathing circle.
