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
   messages --planChat--> setMessages(json)   -------->    thinking shimmer, context menu
                          setMessage(id, json)  ------>  ChatComposer: UITextView (1 to 5
                          appendToMessage(id, json) -->    lines), attach, mic, send/stop,
   composerText --------> setComposerText(text) ------>    Liquid Glass or blur
   isStreaming, placeholder, showsMic,                   pinned to keyboardLayoutGuide
   showsAttach, notice --> properties  --------------->  latest button, notice line
                                                                |
   .on('send' | 'changeText' | 'micPressed' |                   |
       'attachPressed' | 'stopPressed' |        <---- setOnEvent(listener): one
       'linkPressed' | 'contextAction' |              ChatViewEvent per event
       'scrolledAway', ...)
```

Props of `h.chatView`:

| Prop | What it does |
|---|---|
| `messages` | Every message, in order: `{ id, role, status, blocks, note }`. `blocks` are the markdown parser's blocks. `status` is `waiting` (thinking row), `streaming` or `done`. |
| `isStreaming` | Send becomes Stop. |
| `composerText` | The composer's text. The view sets it only when it differs from what it shows, with the caret at the end. |
| `placeholder`, `showsMic`, `showsAttach` | The composer. |
| `notice` | A short line over the composer: listening, an attached file, why a message was not sent. Empty hides it. |

Events: `send { text }`, `changeText { text }`, `micPressed`,
`attachPressed`, `stopPressed`, `linkPressed { url }`,
`contextAction { id, action }` (`copy` or `reply`) and
`scrolledAway { isAtBottom }`.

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

`applyOps` in the same file is what the native side does with these calls,
written in TypeScript. The fake view in the tests uses it, and
`test/wire.test.ts` checks that replaying the calls of a streamed reply gives
exactly the last list. `test/sources.test.ts` checks that the Swift and
Kotlin decoders read every key and block kind, and that both views send
every event kind.

## What is native, per frame

| Moment | JavaScript | Native |
|---|---|---|
| Scrolling, flinging, rubber band | nothing | UICollectionView |
| The keyboard opening, closing, or dragged down | nothing | `keyboardLayoutGuide` moves the composer; the list's bottom inset and offset change in the same layout pass, inside UIKit's animation |
| The composer growing to five lines | nothing | the text view's height constraint |
| The thinking row | nothing | a Core Animation gradient over "Thinking" |
| A piece of a streamed reply | one message update: `appendToMessage` with the tail | the one cell is configured again (`reconfigureItems`, no animation) and measured |
| The latest button appearing | nothing (`scrolledAway` is sent once per change) | the view decides from its own offset |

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
   scrolls there.
3. **The reply is written into that room.** The room is the viewport less
   everything from the pinned message's top to the end of the content. As
   the reply grows, the content grows by as much as the room shrinks, so the
   highest offset stays the same and nothing moves.
4. **No auto-follow.** Once the reply is longer than the room, it grows
   below the screen. The view never scrolls to follow it.
5. **The latest button** (a round down arrow over the composer) shows when
   the end of the content is out of view, and scrolls there when pressed.
6. **A finger is never fought.** The view changes the offset itself only on
   open, on send, on the latest button, and when the keyboard moves while
   nobody is touching the list (an interactive dismiss is a touch).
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
| Context menu | nitro-system's menu: Select and Reply | UIContextMenuInteraction on the message: Copy and Reply |
| Thinking | the shader view, or three dots | a Core Animation shimmer |
| Shared | the `ChatHistory` query, `SendChat` and `StreamReply` Commands, the fake server, speech (Mic), the document picker (Attach), `OpenLink` | the same |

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
- **Links are found by a tap, not by text selection.** Reply text is not
  selectable, so a long press opens the message's menu instead of selecting
  words. A tap asks a hand-built TextKit 1 layout manager which character is
  under the finger and opens its link. Links in a user's own message are not
  tappable (they show as typed).
- **A user message is shown as typed,** in one paragraph, not as markdown.
- **The attached file has no remove button** on this screen; Attach again
  replaces it. The notice says which file goes with the next message.

## Android

Same API, best effort, not built:

- RecyclerView with a ListAdapter and DiffUtil by message id; a row is
  bound again only when its message changed.
- Markdown as `SpannableStringBuilder` (bold, italic, monospace, links as
  `ClickableSpan`), code blocks in a `HorizontalScrollView`.
- The composer follows the keyboard frame by frame through
  `WindowInsetsAnimationCompat`; the list's bottom padding follows.
- Simpler than iOS: no glass (a light rounded bar), a pulsing "Thinking"
  rather than a shimmer, text-glyph buttons rather than icons, a PopupMenu
  for Copy and Reply, and the reply room is measured only while the pinned
  message and the last message are both laid out.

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
N9. Long-press a reply. Is there a menu with Copy and Reply? Paste somewhere
    after Copy. Does Reply put the quoted message in the composer?
N10. Tap "the guide" at the end of the first scripted answer. Does Safari
     open it?
N11. The second answer has a code block: is it monospaced, in a grey box
     that scrolls sideways?
N12. Is the composer Liquid Glass on iOS 26, and a blur on iOS 18?
N13. Press Mic, speak, press Mic. Do the words appear in the composer, and
     does the line over it say Listening? Press +, pick a file: does the
     line name it? Send: does the message end with the attachment line?
N14. Rotate, or use a bigger text size: do the cells resize without overlap?
N15. Compare with Chat: which feels better when sending, streaming,
     scrolling and moving the keyboard? In your own words.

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
  snapshot, `reconfigureItems` only names ids the snapshot has, and item
  frames are read only after checking the section and item exist.
