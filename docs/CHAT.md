# The Chat screen

The Chat screen is a conversation with a pretend coach. It puts several
hard parts of a chat app on the main thread at once: a list that grows
while you read it, text that arrives a word at a time, a composer that
moves with the keyboard, and a reply that has to stop when asked.

The code is in `packages/effect-ui-nitro/playground/chat/`:

| File | What it holds |
|---|---|
| `chat.ts` | The screen and its message row |
| `rpc.ts` | The RPC contract (`ChatRpcs`) and `ChatClient`, with its two ways to reach a server |
| `server.ts` | The fake server that runs in the app |
| `data.ts` | The Query and Commands the screen uses |
| `markdown.ts` | The streaming markdown parser |
| `markdownView.ts` | Markdown drawn with native views |
| `follow.ts` | What the screen keeps for scrolling: the pinned message, Latest |
| `thinkingDots.ts` | The thinking dots, for an app without the shader view |

## What the screen shows

- **The conversation.** Messages in Nitro UI's native list, oldest at the
  top. Your messages are black bubbles on the right; replies are grey
  bubbles across the width. Replies are drawn as markdown: headings,
  bold, lists, code blocks, quotes and links.
- **The composer.** A Liquid Glass bar at the bottom (a plain view before
  iOS 26) with `+` (attach a file), a text field that grows to about five
  lines, Mic, and Send. While a reply is coming, Send turns into Stop.
- **Mic.** Press Mic and speak: the words fill the field as they are
  heard, after anything already typed. The line over the composer says
  `Listening. Press Mic again to stop.` The final text stays in the field
  for you to send. Press Mic again to stop; Send also stops it.
- **Attach.** `+` opens the system file picker. The file shows as a chip
  over the field, `Plan.pdf, 1.5 KB`, with Remove. Send adds a line to the
  message, `Attached: Plan.pdf (1.5 KB)`, and the fake server's reply
  starts with `I have your file Plan.pdf.` Only the name and size are
  sent; the file's bytes are not uploaded. A file alone can be sent.
- **Thinking.** Until the reply's first word arrives, its bubble shows the
  thinking indicator: a short bar with a band of light moving across it
  and the word `Thinking`, drawn by the shader view. In an app without the
  shader view, three dots that fade in turn take its place.
- **Latest.** A small button floating over the bottom of the list, just
  above the composer. It fades in once the end of the conversation is more
  than 120 points out of view, and out again within 40. Press it to scroll
  there.
- **Message menu.** Long-press a message for the system's context menu:
  Select (Deselect when it is selected) gives the message a border, and
  Reply puts the message, quoted with `> `, at the top of the field. In an
  app without nitro-system's context menu, UIKit's half-second long press
  selects it instead. There is nothing to do with a selected
  message yet: Nitro UI has no pasteboard, so Copy is left out.

What to try: open Chat, type a question and press Send. Your message
shows at once and slides to the top of the list, then the dots, then the
reply word by word in the space under it. Press Stop halfway through a
second reply: the words stop and the line under the bubble says
`Stopped.` More in [What to try](#what-to-try).

## How a reply flows

```mermaid
sequenceDiagram
    participant Screen as Chat screen (Effect UI)
    participant Cache as Query cache
    participant Client as ChatClient (RpcClient)
    participant Server as Server (fake in the app, or HTTP)

    Screen->>Cache: SendChat: patch the history with the new message
    Screen->>Client: ChatSend { id, text }
    Client->>Server: ChatSend
    Server-->>Client: { replyId }
    Client-->>Screen: Sent { replyId }
    Screen->>Client: StreamReply (a Stream Command)
    Client->>Server: ChatReply { replyId }
    loop each word
        Server-->>Client: "word "
        Client-->>Screen: GotPiece: the reply's text grows
        Screen->>Screen: parse from the last block, draw the last block
    end
    Server-->>Client: end of stream
    Client-->>Screen: GotPiece { isDone }
    Screen->>Cache: the history is old: read it again, with the reply saved
```

Step by step:

1. **Send.** `SendChat` is a Command. Its optimistic patch puts your
   message in the history at once, so it shows before the server has it.
   If the server refuses, the patch comes off and your text goes back in
   the field.
2. **The reply.** The server answers `ChatSend` with a reply id at once.
   The words come from a second RPC, `ChatReply`, a stream. The screen runs
   it as `StreamReply`, an Effect UI Stream Command: each piece becomes a
   `GotPiece` Message.
3. **Stop.** `Command.interrupt(StreamReply)` interrupts the stream. Effect
   RPC sends the interrupt to the server, the server's stream stops, and
   it saves what it had sent. Leaving the screen interrupts it the same
   way.
4. **The end.** However `StreamReply` ends, it marks the history old, so
   the query reads it again with the saved reply in it. The reply keeps
   its id, so its row does not jump.

The screen never sees how the client reaches the server. It asks
`ChatClient`, which has two layers:

| Layer | How it reaches the server | Used for |
|---|---|---|
| `ChatClient.inProcess(fakeServer().layer)` | Effect RPC's client and server in the same JavaScript, with no serialization | the app (default), tests |
| `ChatClient.http(url)` | Effect RPC over HTTP, NDJSON, with `fetch` | a real server: set `CHAT_URL` in `app/src/index.ts` |

The HTTP layer is the shape journai's apps use for `AppRpc` at `/rpc`:
`RpcClient.layerProtocolHttp`, `RpcSerialization.layerNdjson` and
`FetchHttpClient`.

### Can the phone stream an HTTP body?

Yes, as far as the code shows. Nitro UI's runtime installs `fetch` from
`nitro-networking`. Its response has a `body` that is a `ReadableStream`
fed by `Response.readBodyChunk()`, which hands over the bytes received
since the last call. Hermes has `TextDecoder`. Effect's `FetchHttpClient`
reads `response.body` as a stream, so each NDJSON line can reach the
screen as it arrives. This was read in the source, not run on a phone.

In the tests, `ChatClient.http` talks to the fake server's handlers
behind Effect's own RPC HTTP server, turned into a web handler. The
requests and replies are real HTTP messages with NDJSON bodies, and a
test checks that the first word reaches the client before the server has
made the third.

## Streaming markdown

`markdown.ts` reads paragraphs, headings, bullet and numbered lists
(nested), fenced code, block quotes and rules, and inside text bold,
italic, inline code and links. Not HTML, tables, images, setext headings
or indented code. Lines of a paragraph are joined with a space.

Text that is still streaming is parsed as **open**:

- An unclosed `**bold`, `*italic` or `` `code `` shows as if it were closed.
- Marks at the very end with nothing after them (`**`, `` ` ``, `[`) are
  hidden until a word follows, so raw asterisks do not flash on screen.
- A link whose address is still coming shows its words as a link that
  cannot be opened yet.
- An unclosed code fence shows as code. A last line that may be half of
  the closing fence is left out.
- A CR at the very end waits, in case an LF follows.

Once a block is followed by another, it is read as complete text.

**Only the tail.** `advance(state, text)` reads again only from the start
of the last block (or the last two, when the last block starts on the
last line, since a half written line such as `-` can still change where
the block before it ends). Blocks before that keep their objects. Each
block is its own child component (`MarkdownBlock`) with the block as its
prop, and Effect UI skips a child whose props are equal, so a new word
draws one block. A test streams several replies a character at a time
and checks every step against a parse of the whole text.

**What a label can do.** Nitro UI's `Label` has one style for all its
text: no styled runs, no italic, and no monospace system font (its `font`
takes a font file bundled with the app). So:

- a paragraph in one plain style is one label;
- a paragraph with bold, code or links is a wrapping row of labels, one
  per word. Lines break between words, but the line height and the space
  at the end of a line are not quite a label's;
- italic is drawn grey, inline code on a grey chip, both in the system
  font. A code block uses the system font too.

Styled runs in Nitro UI's label (an attributed string) would replace the
word labels with one label per paragraph.

## Scrolling and the keyboard

The Chat screen scrolls the way the ChatGPT and Claude apps do on iOS. The
work is native, in `packages/nitro-chat-scroll`; JavaScript does nothing
per frame.

### What it does

1. **Send.** Your message moves to the top of the list with a smooth
   scroll, 8 points under the top. The space under it is left empty for
   the reply. The reply streams into that space and nothing moves.
2. **While the reply streams**, the list does not follow it. If it grows
   past the bottom, it goes on under the composer and Latest appears once
   it is 120 points past; you read from the top.
3. **Your finger wins.** You can scroll at any time. A touch stops the
   smooth scroll where it is (it is UIKit's own animated scroll).
4. **The keyboard.** The composer sits on the keyboard and moves with it,
   frame by frame. Dragging the list down pulls the keyboard down with
   your finger (interactive dismissal), and the composer follows. When the
   keyboard opens, what was at the bottom of the list stays in view.
5. **Opening** the conversation shows its end, with no jump: the list is
   hidden until it is there.
6. **Reports.** The phone tells JavaScript where the list is (offset,
   content height, visible height, the space, the keyboard's cover, at the
   bottom or not, dragging or not): at most every 100 ms while it moves,
   once after it stops, and at once when "at the bottom" changes. The
   screen decides from these whether Latest shows (below) and draws only
   when that changes, so scrolling draws nothing.

### Latest never moves the list

Before December 2026 Latest was in the dock, above the composer, and was
added and removed as "at the bottom" changed. Each time, the dock grew or
shrank by its height, so the list got shorter or taller: what was on
screen jumped, the space under a sent message changed with the list's
height, and the new height could flip "at the bottom" back, which removed
Latest again. On the simulator the chat jumped about. Now:

- **Always there, out of the flow.** Latest is in `chat-body` with the
  list, absolutely placed 8 points above the list's bottom edge and
  centred. It is never added or removed: hidden, its opacity is 0 and it
  takes no touches (`isUserInteractionEnabled` false). A Mount fades it in
  and out over 0.18 s with `View.animate`. The scroll module moves it up
  with the dock for the keyboard (`lift`), with the same transform, so it
  stays just above the composer. It cannot be a child of the dock placed
  above it: UIKit gives no touches to a view outside its parent's bounds.
- **Near the end, with a band.** `Follow.watched` measures how far the end
  of the messages is under the view. Latest shows past 120 points and
  hides within 40; in between it stays as it was, so a list moving to and
  fro near one line does not make it flicker.
- **The reply space counts as the end.** While the space under a sent
  message shows, the end of the messages is in view, so Latest is hidden.
  After Send or Latest, the list is on its way to the end, so Latest stays
  hidden until it gets there (for Send, once the new message is in and the
  end is within 40) or a finger drags the list.

Other things that could move the list, checked at the same time:

| What | Moves the list? |
|---|---|
| Latest showing or hiding | It did; it is out of the flow now |
| The first word replacing the thinking indicator | The indicator sits in a slot one body line (22 points) tall, so the row keeps its height. It was 20 (dots) or about 16 (shader) |
| Each streaming word | Only the reply's row grows, inside the list; the space shrinks by as much while a message is pinned |
| Send turning into Stop | No: both are 36 points tall |
| The empty-chat line | 0 tall whenever there are rows |
| The notice line, the attachment chip, the field growing | Yes, they change the dock's height and so the list's. They change only when you type, pick a file, press Mic or Send, never per word or per report. The module works the space out again from the list's new height |

### The space under the reply

```
 ┌───────────── list ─────────────┐ ← offset: the top of what you see
 │ ▸ your message  (8 pt under)   │
 │   reply so far ...             │
 │                                │ ← end of the messages (content height)
 │   space                        │   space = max(0, viewport - 8
 │   (empty, part of the bottom   │       - (your message + reply so far))
 │    content inset)              │
 ├────────────────────────────────┤ ← viewport ends
 │   composer, keyboard  (cover)  │   bottom inset = cover + space
 └────────────────────────────────┘
```

- The list can scroll no further than `content + space - viewport`, which
  is exactly the offset that puts your message at the top. As the reply
  grows by `d`, the content grows by `d` and the space shrinks by `d`, so
  that limit, and the list, stay where they are.
- Once the reply is taller than what is left of the viewport, the space
  is 0 and the reply runs on below.
- A message taller than 120 points shows only its last 120 points at the
  top, so the reply has room.
- When the keyboard opens over a pinned message, the space gives up the
  keyboard's height first, so the message stays at the top.

The sums are plain functions in `nitro-chat-scroll/src/math.ts`, with
tests, and `ios/ChatScrollMath.swift` does the same sums line for line.

### What runs where

| Part | Where |
|---|---|
| The pin's smooth scroll, Latest's scroll | UIKit (`setContentOffset(animated:)`) |
| The space, worked out again when the content or the list's size changes | Swift, on KVO of `contentSize` and `bounds` |
| The composer on the keyboard | Swift: one UIView animation with the keyboard's own duration and curve moves the dock, the bottom inset and the offset together |
| Interactive dismissal | UIKit (`keyboardDismissMode = .interactive`); while a finger drags with the keyboard up, a display link reads the keyboard layout guide each frame and moves the dock and the inset |
| Opening at the end | Swift: the list holds its end until a finger drags it, a pin or Latest |
| Where the list is, at the bottom or not | Swift, reported to JavaScript at most every 100 ms |
| Latest's place with the keyboard | Swift: the dock's transform, set on Latest too (`lift`) |
| Which message to pin, when Latest is pressed, whether Latest shows | JavaScript (`follow.ts`): one Message per Send, per press, per change of whether Latest shows |

### How it reaches the views

Nitro UI's `ListView` reports nothing about scrolling, and its anchor
cannot leave room for a reply. Its views can be reached, though: a Nitro
module that takes a Nitro UI `View` as a parameter gets the UIView behind
it (`view.view`), as nitro-fluid does. The list's UIView holds a
UICollectionView, which the module finds and works on. It does not take
the collection view's delegate (Nitro UI's list uses it); it observes
`contentOffset`, `contentSize` and `bounds` with block KVO, adds itself as
a target of the scroll view's own pan recogniser, and listens for
`keyboardWillChangeFrame`. It finds the pinned row through the list's
diffable data source by id, with the row index as a fallback. Chat no
longer uses the list's anchor.

The screen hands over the views with a Mount (`ScrollChat` in `chat.ts`)
on its root. The Mount finds `chat-list` and `chat-dock` (the view that
holds the notice, the attachment chip and the composer) and calls
`ChatScroller.attach`, then hands over `chat-latest` with `lift`.
`ChatScroller` is an Effect service with a live layer
(`nitro-chat-scroll/effect/live`), a `none` layer and a fake. The list is
always in the tree, 0 tall with no rows, and the empty line keeps its
slot, so Effect UI never swaps the dock or the list for another native
view while the module holds them.

**Android** has a stub that says it does not handle the keyboard. The
screen then pads itself from Nitro UI's keyboard inset, as before, and
the list scrolls as Nitro UI's list does, with no reports and no Latest.

### What to try

On a phone, or on the simulator with the software keyboard on (I/O,
Keyboard, Toggle Software Keyboard):

1. **Send three messages**, each after the reply before it ends. Each
   time your message should slide to the top and the reply fill in under
   it, with nothing jumping. Before the third, scroll up: Send still
   brings your message to the top.
2. **Scroll while a reply streams.** Drag the list up and down while the
   words come. It should follow your finger and never pull back. Latest
   shows when the end is out of view; press it.
3. **Drag the list to dismiss the keyboard.** Tap the field, then drag
   the list down slowly: the keyboard should come down under your finger
   with the composer on top of it. Let go halfway: it opens or closes,
   and the composer goes with it.
4. Leave Chat and open it again: it should open at the end.

### What to check on a device

- The composer stays on the keyboard frame by frame, opening, closing and
  during a drag. The drag reads the keyboard layout guide each frame; that
  is the part least certain to follow a finger.
- Interactive dismissal starts when the finger reaches the keyboard, not
  the composer (the composer is not the keyboard's accessory view).
- The pin's scroll lands with the message 8 points under the top. A new
  cell starts at the estimated 80 points; the scroll starts one run loop
  turn after the row appears, once Nitro UI has sized it, but may still
  land a little off.
- No flash on opening: the list is hidden until its end is in place, and
  shown after 0.8 s at most.
- A touch during the pin's scroll stops it.
- Latest shows and hides at the right moments, and nothing stutters while
  scrolling.

## The keyboard without the module

The window's view controller reports the keyboard's inset
(`ViewController.keyboardInset`, on every frame while the keyboard
moves). The host passes it on as `natives.keyboard`. When the scroll
module does not handle the keyboard (Android, or an app without it), the
screen listens with a Subscription and sets its bottom padding to the
bottom safe area plus the inset, so the composer rides on top of the
keyboard and the list gets shorter. Each step is a Message and a draw.

## Holding a message

A row has no press of its own that begins at once. Before December 2026
each row had a long press with no delay (for `pressIn` and `pressOut`,
which fed a half-second hold timer and the old follow rule). On a phone
it took every touch before the list's pan and before taps inside the row,
so the screen felt "pretty much unclickable" and scrolled badly. Now:

- With nitro-system's context menu in the app (`hasContextMenu`), the row
  carries `.contextMenu(...)` with Select and Reply and nothing else.
  UIKit's context menu interaction lets the list scroll.
- Without it (Android today), the row listens for `longPress`: UIKit's
  own long press of half a second, which fails as soon as the finger
  moves, so a drag scrolls. It selects the message.

A test on the fake phone checks that no row has a press with no delay.
The composer's buttons still have one (for `pressedStyle`); they are not
in a scroll view.

## Thinking indicator

With the shader view in the app (`shaderSupport` is `gpu` or `plain`),
the reply shows `thinkingIndicator` from `playground/thinking.ts`: a
`shader` element running the built-in `thinking` shader, which keeps its
own clock on the native side, so it costs no JavaScript per frame. Its
testID is `thinking-<reply id>` and the bar's is `thinking-<reply id>-bar`.

Without it (`none`), `thinkingDots.ts` is one function returning a row of
three dots. A Mount
fades them in turn by setting each dot's `opacity` on every frame from
the clock, with no Message and no draw. Nitro UI's `View.animate` has no
repeat, so a loop on the native side would need a new animation each
time one ends.

## Mic and Attach

Both use nitro-system's Effect services through the System screen's
Commands (`AskMicrophone`, `StopListening`, `PickDocument` in
`playground/system.ts`), so the app provides them once.

- Mic: `AskMicrophone`, then a Subscription over `Speech.listen()` for one
  session per press. Each transcript replaces the heard part of the field;
  the final one ends the session. A second press runs `StopListening`, and
  the final transcript still arrives. Send takes the Subscription away,
  which cancels the session, so no words arrive after the send.
- Attach: `PickDocument`. A cancel keeps whatever file was there. The
  attachment line is made by `attachmentLine` in `rpc.ts`, and the fake
  server reads it back with `attachedNames`. The RPC contract is unchanged:
  the line is part of the message text.

## What is real and what is fake

| Part | Real or fake |
|---|---|
| Effect RPC client and server, interrupts | real, in the same JavaScript |
| The server's answers | fake: three scripted markdown answers, in turn, with made up delays |
| HTTP with NDJSON | real code, checked in Node against Effect's own HTTP server; not run on a phone |
| Query cache, Commands, Stream Command | real Effect UI |
| Native list, glass, keyboard inset, link opening | real Nitro UI calls on the phone, the fake phone in tests |
| Scrolling, reply space, composer on the keyboard | `nitro-chat-scroll`'s Swift on iOS (never compiled yet), its fake in tests, a stub on Android |

## Tests

On the fake phone, in Node (`bun run test`):

- `markdown.test.ts`: blocks, inline marks, open text (partial tokens,
  unclosed fences, CRLF), nested lists, a long reply, and streaming one
  character at a time against a full parse.
- `chatRpc.test.ts`: the fake streams words in order on Effect's Clock;
  stopping the reader stops the server; the HTTP client streams over
  NDJSON and brings errors back.
- `chat.test.ts`: history in the list; Send clears the field and shows
  the message at once; thinking dots until the first word; only the last
  block is drawn again; earlier labels are not touched; Stop; no row has
  a press with no delay; holding (UIKit's long press) selects; links; the
  dots fade with no draw.
- `chatScroll.test.ts`, on nitro-chat-scroll's fake, with rows of known
  height: the list and the dock go to the module and the list opens at
  its end; the module lets go when the screen goes; Send pins the message
  8 points under the top with a smooth scroll and the right space; the
  space shrinks as the reply grows and reaches 0 while the list stays
  put; streaming scrolls nothing and Latest shows once the reply runs
  past the bottom; Latest after a drag scrolls to the end and hides;
  scrolling back down hides it; with the module the keyboard moves the
  dock, inset and offset together and the screen does not pad; without
  it the screen pads from the inset. Latest is always in the tree, fades
  in and out, is lifted with the dock, and the screen's layout is the
  same whether it shows or not; it stays hidden after Send while the pin's
  scroll is under way (the fake can hold an animated scroll until
  `land()`) and while the reply space shows; it shows past 120 points and
  hides within 40, with no flicker in between.
- `chatConnections.test.ts`: the shader indicator with the shader view
  and the dots without it, also through the App; Mic filling the field
  from the fake speech stream, a second press, a refusal and Send while
  listening; the attachment chip, Remove, a cancel, and the sent message
  carrying the line; the context menu's Select and Reply, and no
  recogniser on a row beside the menu.
- `anchor.test.ts`: the host sends the anchor after the snapshot, only
  when it changes, and the long press event.

In `app/`, `bun run smoke` opens Chat in the real bundle, sends a
message, sees the shader indicator, waits for the streamed reply, then
checks that the list and dock went to the scroll module (its fake) and
that the message was pinned, then uses Mic and Attach, sends again, and
picks Reply from a message's menu.

In `packages/nitro-chat-scroll` (`bun run test`): the sums in `math.ts`
(the space, the pinned offset, the bottom, the keyboard, the throttle),
the Effect service (attach and let go, a newer attach wins, reports as a
stream) and the fake.

## What still needs a device

- Everything in [What to check on a device](#what-to-check-on-a-device),
  after the first build of `nitro-chat-scroll`'s Swift.
- That taps on messages, links and the composer register at once, and a
  drag that starts on a message scrolls (the rows' no-delay press is
  gone).
- Whether the multiline field grows and stops at its maximum height, and
  scrolls inside after that.
- Word labels in a wrapping row: whether lines break and space as a
  reader expects, and how long a long styled reply takes to draw.
- Streaming over HTTP on the phone: `nitro-networking`'s body stream,
  its headers, and NDJSON lines split across chunks.
- `Linking.openURL` for links.
- The context menu on a row in a list cell.
- Speech into the field on a phone (the simulator has no microphone
  input worth testing), and the file picker's sheet over the keyboard.
- Liquid Glass on the composer over the list.
- The fixed 34 point bottom inset stands in for the safe area, as the 54
  point top inset does.
