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
| `follow.ts` | When the list keeps the newest message in view |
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
- **Latest.** A small button over the composer that shows when the list
  has stopped following new content. Press it to follow again.
- **Message menu.** Long-press a message for the system's context menu:
  Select (Deselect when it is selected) gives the message a border, and
  Reply puts the message, quoted with `> `, at the top of the field. In an
  app without nitro-system's context menu, holding a message for half a
  second selects it instead. There is nothing to do with a selected
  message yet: Nitro UI has no pasteboard, so Copy is left out.

What to try: open Chat, type a question and press Send. Your message
shows at once, then the dots, then the reply word by word. Press Stop
halfway through a second reply: the words stop and the line under the
bubble says `Stopped.` Scroll up while a reply streams: the list stays where you put
it, and Latest appears.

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

## Following new content

Nitro UI's list tells JavaScript nothing about scrolling: no offset, no
"at the end", no drag events. It has an anchor (`setAnchorItemId`): a row
the list keeps in place, here with its bottom edge at the bottom of the
list, until a finger drags the list. The host now passes it through as
the list's `anchor` prop.

The rule (`follow.ts`):

- The list follows from the start: the newest message is anchored. As a
  reply grows, its bottom edge stays in view.
- A finger on a message stops following. The list is not anchored while
  the finger is down, and following stays off after it lifts, since the
  list may have scrolled.
- Send and Latest start following again. Each start has a new number, so
  the anchor is sent again even when the newest message is the same.

Without scroll events, "at the end" means "has not touched the list since
following last started". Someone who scrolls up and back down by hand is
not followed until they press Latest. A touch on the empty part of a
short list is not seen at all, but a short list has nothing to scroll.

## The keyboard

The window's view controller reports the keyboard's inset
(`ViewController.keyboardInset`, on every frame while the keyboard
moves). The host passes it on as `natives.keyboard`. The screen listens
with a Subscription and sets its bottom padding to the bottom safe area
plus the inset, so the composer rides on top of the keyboard and the list
gets shorter. With the newest message anchored, it stays in view as the
list shrinks.

Each step of the keyboard's movement is a Message and a draw of the Chat
screen. Whether that keeps up with the keyboard on a phone is not known.

## Holding a message

With nitro-system's context menu in the app (`hasContextMenu`), the row
carries `.contextMenu(...)` with Select and Reply, and the hold timer
below is off. Both answer the same long press of about half a second, so
with both on, a long press would select the message and open the menu at
once. The menu does more (Reply) and is what a person expects on iOS, so
it wins where it exists; the timer stays for an app without it (Android
today). Whether UIKit's menu and the row's no-delay recogniser get along
inside a list cell is not yet seen on a device.

Without the menu:

The row listens for `pressIn` and `pressOut` (a long press recogniser
with no delay, which also tells the follow rule a finger is down). A
Subscription waits half a second after `pressIn`; if the finger is still
down, the message is selected. The host also has a `longPress` event (a
UIKit long press of half a second), but a view with both recognisers
would have the one with no delay take the touch first, so the row uses
the timer.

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
| Native list, anchor, glass, keyboard inset, link opening | real Nitro UI calls on the phone, the fake phone in tests |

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
  block is drawn again; earlier labels are not touched; Stop; the follow
  rule; holding to select; links; the keyboard inset; the dots fade with
  no draw.
- `chatConnections.test.ts`: the shader indicator with the shader view
  and the dots without it, also through the App; Mic filling the field
  from the fake speech stream, a second press, a refusal and Send while
  listening; the attachment chip, Remove, a cancel, and the sent message
  carrying the line; the context menu's Select and Reply, and no hold
  timer beside it.
- `anchor.test.ts`: the host sends the anchor after the snapshot, only
  when it changes, and the long press event.

In `app/`, `bun run smoke` opens Chat in the real bundle, sends a
message, sees the shader indicator, waits for the streamed reply, then
uses Mic and Attach, sends again, and picks Reply from a message's menu.

## What still needs a device

- Whether the anchor keeps the growing reply's bottom edge in view
  smoothly, and whether a drag lets go of it as the source says.
- Whether the rows' no-delay long press lets the list start scrolling.
  If it does not, the follow rule and selection need another way to see
  a touch.
- Whether a Message and a draw on every frame of the keyboard's movement
  keeps the composer on the keyboard.
- Whether the multiline field grows and stops at its maximum height, and
  scrolls inside after that.
- Word labels in a wrapping row: whether lines break and space as a
  reader expects, and how long a long styled reply takes to draw.
- Streaming over HTTP on the phone: `nitro-networking`'s body stream,
  its headers, and NDJSON lines split across chunks.
- `Linking.openURL` for links.
- The context menu on a row in a list cell, beside the row's no-delay
  press recogniser.
- Speech into the field on a phone (the simulator has no microphone
  input worth testing), and the file picker's sheet over the keyboard.
- Liquid Glass on the composer over the list.
- The fixed 34 point bottom inset stands in for the safe area, as the 54
  point top inset does.
