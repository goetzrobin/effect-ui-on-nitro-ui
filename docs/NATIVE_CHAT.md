# Native chat

The Native chat screen shows the same conversation as the Chat screen, but
one native view draws all of it: the list of messages, the markdown in each
message, the thinking row, the composer and its ride on the keyboard. Effect
UI sends the view data and gets events back. The view is
`packages/nitro-chat-view`, element tag `chatView`.

A parallel branch (`feat/chat-scroll`) keeps the Chat screen's list, which is
built from host-drawn views inside Nitro UI's ListView, and attaches a native
helper to fix its scrolling and keyboard behaviour. This branch tries the
other approach so the two can be compared on a phone.

## Why a fully native view

On the Chat screen, every message is a small Effect UI tree inside a cell.
The keyboard inset reaches JavaScript on every frame while the keyboard
moves, and the screen pads itself by that inset. Following the newest
message is an anchor that Nitro UI holds. Each part works, but scrolling,
the keyboard and the list's sizes are decided in several places, and some of
them are in JavaScript, on the same thread UIKit draws on.

In a native chat app the list, the keyboard and the composer are one UIKit
view that knows its own sizes. When the keyboard moves, the composer moves
with it through `keyboardLayoutGuide`, inside UIKit's own animation, and the
list adjusts its inset in the same layout pass. No code outside UIKit runs
for any of this. That is what this view does.

## The API between Effect UI and the view

```
 Effect UI (JavaScript, main thread)                 nitro-chat-view (UIKit / Android views)
 ---------------------------------                   ----------------------------------------
 NativeChat screen                                   ChatView (HybridChatView)
   Model: draft, reply, notice, ...                    ChatSurface
   view: h.chatView.set({...}).on(...)                   UICollectionView (list layout,
          |                                                diffable data source by id)
          v                                              ChatMessageCell: markdown as
 host: chatView driver                                     NSAttributedString, code boxes,
   messages --planChat--> setMessages(json)   -------->    thinking shimmer, selectable
                          setMessage(id, json)  ------>    reply text, action row,
                          appendToMessage(id, json) -->    attachments
   composerText --------> setComposerText(text) ------>  ChatComposer: UITextView (1 to 5
   composerAttachments -> setComposerAttachments(json)     lines), attach menu, chips,
   isStreaming, placeholder, showsMic,                     mic, send/stop, Liquid Glass
   showsAttach, notice --> properties  --------------->    or blur, on keyboardLayoutGuide
                                                         ChatAttachmentPicker, Quick Look,
                                                           share sheet
                                                         latest button, notice line
                                                                |
   .on('send' | 'changeText' | 'micPressed' |                   |
       'attachPressed' | 'stopPressed' |        <---- setOnEvent(listener): one
       'linkPressed' | 'contextAction' |              ChatViewEvent per event
       'scrolledAway' | 'askAbout' |
       'attachmentsPicked' | 'attachmentRemoved')
```

Props of `h.chatView`:

| Prop | What it does |
|---|---|
| `messages` | Every message, in order: `{ id, role, status, blocks, note, attachments, feedback }`. `blocks` are the markdown parser's blocks. `status` is `waiting` (thinking row), `streaming` or `done`. `attachments` are `{ id, kind, name, size, uri, width, height }`; `feedback` is `good`, `bad` or left out. |
| `isStreaming` | Send becomes Stop. |
| `composerText` | The composer's text. The view sets it only when it differs from what it shows, with the caret at the end. |
| `composerAttachments` | What waits for Send, shown over the field with remove buttons. JavaScript owns the list, as it owns the text. |
| `placeholder`, `showsMic`, `showsAttach` | The composer. |
| `notice` | A short line over the composer: listening, an attached file, why a message was not sent. Empty hides it. |

Events: `send { text }`, `changeText { text }`, `micPressed`,
`attachPressed { source }` (`files`), `stopPressed`, `linkPressed { url }`,
`contextAction { id, action }`, `scrolledAway { isAtBottom }`,
`askAbout { id, text }`, `attachmentsPicked { attachments }` and
`attachmentRemoved { id }`.

`contextAction`'s `action` is one of `copy`, `retry`, `good`, `bad`,
`share` (a reply's action row), `edit` (a user message's menu) or `reply`.
Copy and Share are done natively before the event; the screen does the
rest.

### The wire

Messages cross as JSON, decoded once per call on the native side
(`ios/ChatWire.swift`, `android/.../ChatWire.kt`). Keys are short (`k` for a
block's kind, `t` for a run's text, `b`, `i`, `c` for bold, italic and code,
`h` for a link's address) because a streaming reply sends its tail on every
piece. `src/wire.ts` holds the types, the conversion from the parser's blocks
and `planChat`, which turns the last list of messages and the new one into
the fewest calls:

- `setMessages` when a message was added, removed or moved. The native list
  diffs it by id and keeps every cell whose message did not change.
- `appendToMessage(id, { keep, blocks })` when a message's leading blocks are
  the same objects as before. The streaming parser keeps settled blocks by
  object, so a reply that grows sends only the blocks from the one being
  written to the end.
- `setMessage(id, message)` for any other change to one message (its status,
  its note, or a first block that changed).

A message's attachments go as `att` and its feedback as `fb`, both left out
when there are none. A change to either sends the whole message.

`applyOps` in the same file is what the native side does with these calls,
written in TypeScript. The fake view in the tests uses it, and
`test/wire.test.ts` checks that replaying the calls of a streamed reply gives
exactly the last list. `test/sources.test.ts` checks that the Swift and
Kotlin decoders read every key (attachment keys included) and block kind,
that both views send every event kind (Android sends no
`attachmentsPicked`: it has no photo picker of its own), and that the Swift
scroll math matches `src/scroll.ts`.

## What is native, per frame

| Moment | JavaScript | Native |
|---|---|---|
| Scrolling, flinging, rubber band | nothing | UICollectionView |
| The keyboard opening, closing, or dragged down | nothing | `keyboardLayoutGuide` moves the composer; the list's bottom inset and offset change in the same layout pass, inside UIKit's animation |
| The composer growing to five lines | nothing | the text view's height constraint |
| The thinking row | nothing | a Core Animation gradient over "Thinking" |
| A piece of a streamed reply | one message update: `appendToMessage` with the tail | the one cell is configured again (`reconfigureItems`) and laid out in the same pass, no animation; the reply room shrinks by what it grew |
| The latest button appearing | nothing (`scrolledAway` is sent once per change) | the view decides from its own offset |
| Selecting text in a reply | nothing until "Ask Sam about this" | UITextView selection and edit menu |

So the only JavaScript work during streaming is one Message and one draw per
piece, which the Chat screen does too, and none at all during scrolling or
keyboard motion.

## Scrolling rules

What ChatGPT's and Claude's iOS apps do, and how `ChatSurface.swift` does it:

1. **Opening starts at the bottom.** After the first messages arrive and the
   view has a size, it lays the list out and scrolls to the end, then again
   on the next turn of the run loop, since self-sizing cells settle over a
   pass or two.
2. **A sent message goes to the top.** When `setMessages` brings a new user
   message, the view pins it: the list's bottom inset gets extra room, so
   that the message's top can sit at the top of the viewport, and the view
   scrolls there. The target is the cell's laid-out frame, read after
   `layoutIfNeeded`, not an estimate. When the animation lands the frame is
   read again and the offset corrected if a size settled.
3. **The reply is written into that room.** The room is the viewport less
   everything from the pinned message's top to the end of the content. As
   the reply grows, the content grows by as much as the room shrinks, so the
   highest offset stays the same and nothing moves. Until someone scrolls,
   the view holds the pinned message's top at the top of the viewport while
   the room shows, changing the offset only if the message moved.
4. **No auto-follow.** Once the reply is longer than the room, it grows
   below the screen. The view never scrolls to follow it.
5. **The latest button** (a round down arrow over the composer) measures
   the distance to the latest content, reply room included: to the highest
   offset the list allows. While the room shows under a pinned message, the
   list is at the latest. The button shows past 120 points and hides within
   40, so it does not flicker, and never shows while the sent message
   scrolls to the top. Pressing it scrolls to the highest offset.
6. **A finger is never fought.** The view changes the offset itself only on
   open, on send, while holding the pinned message (rule 3), on the latest
   button, and when the keyboard moves while nobody is touching the list
   (an interactive dismiss is a touch).
7. **The keyboard keeps the bottom in view.** If the end of the content was
   in view before the keyboard rose, the view scrolls just enough to keep it
   in view. Room under a pinned message is used up first, so a short answer
   and its question do not move. When the keyboard falls, the offset is only
   clamped, so the content comes down to rest on the composer.

## Compared with the Chat screen

| | Chat | Native chat |
|---|---|---|
| A message | an Effect UI tree per cell, in Nitro UI's ListView | a UICollectionView cell drawn by Swift |
| Markdown | Effect UI views per block (`markdownView.ts`) | NSAttributedString per run of text blocks; code blocks in their own sideways-scrolling box |
| Keyboard | Nitro UI reports the inset each frame; JavaScript pads the screen | `keyboardLayoutGuide`; JavaScript is not told |
| Following the reply | Nitro UI's anchor keeps the newest message's bottom in view | no following; the sent message goes to the top, with room for the reply |
| Composer | `h.glass` with a `textInput` and pressables | one native bar; grows to five lines; Liquid Glass on iOS 26, a blur before |
| Message actions | nitro-system's menu: Select and Reply | a row under each finished reply (Copy, Retry, Good, Bad, Share); Copy and Edit on a user message's long press |
| Selecting text | Select in the menu | reply text is selectable, with "Ask Sam about this" |
| Attachments | one file, named in the message's text | photos, a camera picture and files, as thumbnails and cards; Quick Look on a tap |
| Thinking | the shader view, or three dots | a Core Animation shimmer |
| Shared | the `ChatHistory` query, `SendChat` and `StreamReply` Commands, the fake server, speech (Mic), the document picker (Attach, Files), `OpenLink` | the same, plus `RetryChat` |

Both screens read the same server, so a conversation started in one shows in
the other.

## Choices made overnight

- **JSON on the wire, not Nitro structs.** Markdown blocks nest (lists in
  quotes in lists). Nitro can carry nested structs and variants, but that is
  a lot of generated code to compile for the first time. One JSON string per
  call is decoded with `Codable` in a few lines and is easy to keep in step
  with TypeScript, which the sources test does.
- **One event struct and one listener.** `setOnEvent(listener)` with a
  `ChatViewEvent { kind, text, id, action, url, isAtBottom }` is one Nitro
  callback instead of eight.
- **Two events and one prop beyond the brief.** `stopPressed`, because Send
  becomes Stop while a reply streams. `notice`, so the screen can say what
  the Chat screen shows in its own rows (listening, an attached file, a
  failed send).
- **The composer does not clear itself.** JavaScript owns the text: `send`
  carries it and the screen sets `composerText` back to empty.
- **A Core Animation shimmer for thinking, not the Metal shader.** The
  shader view lives in another Swift module with internal types; using it
  from here would tie the two packages together for one row. The shimmer
  runs in the render server with no code per frame.
- **Replies are full width with no bubble, user messages are dark bubbles on
  the right,** as in ChatGPT's and Claude's apps.
- **A user message is shown as typed,** in one paragraph, not as markdown.
  Links in it are not tappable.

## After the first device test

What the first run on the simulator showed, and what changed:

1. **"The arrow shows up immediately after sending."** The latest button
   measured against the end of the content, which sits above the reply room
   once the sent message is at the top. It now measures against the highest
   offset, room included, with hysteresis (shown past 120 points, hidden
   within 40), and stays hidden while the send scroll runs. The math is in
   `src/scroll.ts` (unit tests in `test/scroll.test.ts`) and
   `ios/ChatScrollMath.swift`; the fake chat view scrolls by the same rules.
2. **"Some drift in the message."** The send scroll now targets the cell's
   laid-out frame and checks it again when it lands. A streamed piece is
   sized in the same pass as its update, without animation, and while the
   room shows the pinned message is held in place, the offset changed only
   if it moved. The fake-phone test checks that the room shrinks by exactly
   what the reply grew and that the sent message never moves on screen.
3. **"No action rows."** Each finished reply has a row of quiet SF Symbols:
   Copy, Retry, Good, Bad, Share. Retry runs the last turn again against the
   fake server (a new `ChatRetry` RPC; only the latest reply can be tried
   again). Good and Bad are kept per reply in the screen's Model and drawn
   filled; pressing the chosen one again clears it. User messages get Copy
   and Edit on a long press of the bubble, not a row: a row under every
   question would double the clutter, and editing is rarer than copying a
   reply. Edit puts the text back in the composer, without the attachments.
4. **"I can't highlight specific text."** Reply text is a selectable
   UITextView (not editable, no scrolling). Links carry UIKit's `.link` and
   open through the delegate, so a tap on a link still works. Replies lost
   their long-press menu, which would have fought the selection; its Copy is
   in the action row. The edit menu has "Ask Sam about this", which quotes
   the selection into the composer.
5. **"Add images or documents."** Attach is a menu: Photo library
   (PHPickerViewController, up to ten images, no permission prompt), Camera
   (UIImagePickerController, offered only where there is a camera, so not on
   the simulator) and Files (nitro-system's document picker, from
   JavaScript). Picked images are copied to the temporary folder. What waits
   for Send shows over the field with remove buttons. In the transcript,
   images are rounded thumbnails and files are cards with an icon, name and
   size; a tap opens Quick Look. The fake server names the files in its
   reply. The camera did not reuse nitro-system's Camera: that one needs a
   live preview view on screen, which a composer does not have.

## Android

Same API, best effort, not built:

- RecyclerView with a ListAdapter and DiffUtil by message id; a row is
  bound again only when its message changed.
- Markdown as `SpannableStringBuilder` (bold, italic, monospace, links as
  `ClickableSpan`), code blocks in a `HorizontalScrollView`.
- The composer follows the keyboard frame by frame through
  `WindowInsetsAnimationCompat`; the list's bottom padding follows.
- Simpler than iOS: no glass (a light rounded bar), a pulsing "Thinking"
  rather than a shimmer, text-glyph buttons rather than icons, text buttons
  in a reply's action row, a PopupMenu with Copy and Edit on a user
  message, and the reply room is measured only while the pinned message and
  the last message are both laid out.
- Reply text is selectable (`setTextIsSelectable`) with "Ask Sam about
  this" in the selection menu; links may stop being tappable on some
  versions once text is selectable.
- Attach offers Files only. Waiting files are chips (tap to remove);
  attachments in a message are small image squares and file cards, with no
  preview yet. The latest button still uses the old rule.

## What to check on a device

Open Chat, send one message, then open Native chat: the same conversation
is there.

N1. Opening: is the end of the last answer just above the composer, nothing
    cut off, and is the composer clear of the home indicator?
N2. Type a question and press Send. Does your question move to the top of
    the list, with empty space under it?
N3. While the answer is written, does the question stay exactly still? Does
    the answer fill the empty space without the list moving?
N4. Send a few more questions (the fake server's answers come in turn, and
    some are long). When an answer is longer than the screen, does it carry
    on below without the list following it? Does the down arrow appear?
N5. Scroll up while it streams. Does anything pull the list back? Press the
    down arrow: does it go to the end?
N6. Tap the composer. Does it rise with the keyboard, stuck to it? With the
    end of the conversation in view, does it stay in view, moving with the
    keyboard and not after it?
N7. Drag the messages down slowly with the keyboard up. Does the keyboard
    follow your finger, the composer on top of it, with no jump in the list?
N8. Type six lines. Does the composer grow to five and then scroll?
N9. Under a finished reply, is there a row of five quiet icons? Press
    Copy and paste somewhere. Press Share: does the share sheet open?
    Long-press your own message: is there a menu with Copy and Edit, and
    does Edit put the text back in the composer?
N10. Tap "the guide" at the end of the first scripted answer. Does Safari
     open it?
N11. The second answer has a code block: is it monospaced, in a grey box
     that scrolls sideways?
N12. Is the composer Liquid Glass on iOS 26, and a blur on iOS 18?
N13. Press Mic, speak, press Mic. Do the words appear in the composer, and
     does the line over it say Listening?
N14. Rotate, or use a bigger text size: do the cells resize without overlap?
N15. Compare with Chat: which feels better when sending, streaming,
     scrolling and moving the keyboard? In your own words.
N16. Send a message. Does the down arrow stay hidden all the way through
     the scroll to the top and while the answer is written? Scroll up a
     little (less than a thumb's width): does it stay hidden? Further: does
     it appear, and does it hide again when you come back near the end?
N17. While the answer streams under your question, watch the question's
     top edge. Does it stay exactly still, with no settle or creep, from
     the moment it lands to the end of the answer?
N18. Press Good on a reply: does the thumb fill in? Press it again: does it
     clear? Press Retry on the last reply: does a new answer replace it?
     Press Retry on an older reply: does the line over the composer say
     only the latest can be tried again?
N19. Long-press a word in a reply. Can you drag the handles to pick a
     phrase? Is "Ask Sam about this" in the menu, and does it quote the
     phrase into the composer? Do links still open with a tap?
N20. Press +. Is there Photo library, Camera (greyed out on the
     simulator) and Files? Pick two photos and a file: do they show over
     the field with remove buttons? Remove one. Send: do the photos show as
     rounded thumbnails and the file as a card, and does the answer name
     them? Tap each: does Quick Look open it? On a phone, take a photo with
     Camera: is it upright?

## First compile: what may need fixing

The Swift and Kotlin have not been compiled. They copy nitro-shader-view's
and nitro-ui-glass's view-module patterns (`HybridChatViewSpec`, `view`,
`layoutNode`, `parentReference`, `gestureRecognizers`; `ViewState` and
`NativeView` on Android). Places most likely to need a change:

- Swift 6 concurrency warnings on calls into `@MainActor` UIKit from the
  Nitro class. The package builds in Swift 5 mode with minimal checking, as
  nitro-shader-view does; every call already goes through `onMain`.
- `ChatTextView` builds TextKit 1 by hand (`NSTextStorage`,
  `NSLayoutManager`, `NSTextContainer`) so the link lookup can use the
  layout manager.
- Self-sizing: user bubbles are `UILabel`s that hug short text and wrap at
  64 points from the left edge; if a long user message is cut off, the
  label's `preferredMaxLayoutWidth` is the place to look.
- Objective-C exceptions are guarded: duplicate ids are dropped before a
  snapshot, `reconfigureItems` only names ids the snapshot has, item
  frames are read only after checking the section and item exist, the
  edit menu checks the selected range against the text's length before
  reading it, and the share sheet gets a popover anchor (iPad raises
  without one).
- New this round, never compiled: `ChatAttachments.swift` (PhotosUI,
  QuickLook, ImageIO), the `UITextView` delegate methods for the edit menu
  (iOS 16) and links (`primaryActionFor` on iOS 17, the older
  `shouldInteractWith` on iOS 16, which warns as deprecated), and the
  cell's new layout: one vertical stack of attachments, bubble, note and
  action row, aligned right for a user message.
- Holding the pinned message sets `contentOffset` from inside the list's
  layout pass. If that loops or stutters on a device, the place to look is
  `holdPin` in `ChatSurface.swift`.
