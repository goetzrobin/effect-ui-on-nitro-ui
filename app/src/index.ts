// The playground app's entry. Nitro UI runs this file on the phone.
//
// The host and the screens live in packages/effect-ui-nitro (src for the
// host, playground for the screens) and are tested there in Node. The app
// imports them through the Bun workspace, so it bundles exactly what the
// tests ran.
import { Layer } from 'effect'
import { NitroModules } from 'nitro-core'
import { App } from 'effect-ui-nitro/playground/app.ts'
import { ChatServices } from 'effect-ui-nitro/playground/chat/data.ts'
import { ChatClient } from 'effect-ui-nitro/playground/chat/rpc.ts'
import { fakeServer } from 'effect-ui-nitro/playground/chat/server.ts'
import { SearchCommands, SearchEngines } from 'effect-ui-nitro/playground/search.ts'
import { SystemCommands } from 'effect-ui-nitro/playground/system.ts'
import { registerApp } from 'effect-ui-nitro/registerApp'
import { ChatScrollerLive } from 'nitro-chat-scroll/effect/live'
import { NoteSearch } from 'nitro-note-index/effect'
import { NoteSearchLive } from 'nitro-note-index/effect/live'
import { CameraLive, DocumentsLive, SpeechLive } from 'nitro-system/effect/live'

/**
 * Where the Chat screen sends its messages. Empty: the fake server in the
 * app. A URL, such as `http://192.168.1.20:3000/rpc`: an Effect RPC server
 * that serves `ChatRpcs` with NDJSON over HTTP.
 */
const CHAT_URL = ''

const chatClient = CHAT_URL === '' ? ChatClient.inProcess(fakeServer().layer) : ChatClient.http(CHAT_URL)

registerApp(
  App,
  natives => ({
    glassSupported: natives.glassSupported,
    // Sheets come from nitro-system, which has them on iOS only for now.
    hasSheets: NitroModules.hasHybridClass('system.SheetPresenter'),
    // Chat's messages get nitro-system's context menu where it is built.
    hasContextMenus: NitroModules.hasHybridClass('system.ContextMenu'),
    // 54 and 34: the status bar and the home indicator on a recent iPhone. The playground does not read the safe area.
    topInset: 54,
    bottomInset: 34,
    shaderSupport: natives.shaderSupport,
    // A new set of Tracking rounds each launch.
    seed: Date.now() % 1_000_000,
  }),
  natives =>
    Layer.mergeAll(
      // Search compares the native index with the same search run in JavaScript on the main thread.
      SearchCommands.pipe(
        Layer.provideMerge(SearchEngines.layer({ swift: NoteSearchLive, js: NoteSearch.mainThread({ now: natives.now }) })),
      ),
      // speech, documents and the camera from nitro-system: for the System screen, and for Chat's Mic and Attach.
      SystemCommands.pipe(Layer.provideMerge(Layer.mergeAll(SpeechLive, DocumentsLive, CameraLive))),
      // The Chat screen: its RPC client, here talking to the fake server in the app.
      ChatServices.pipe(Layer.provide(chatClient)),
      // Chat's scrolling and keyboard, from nitro-chat-scroll (a stand-in where it is not built).
      ChatScrollerLive,
    ),
  { frameBudget: { budgetMs: 6 } },
)
