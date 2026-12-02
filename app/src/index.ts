// The playground app's entry. Nitro UI runs this file on the phone.
//
// The host and the screens live in packages/effect-ui-nitro (src for the
// host, playground for the screens) and are tested there in Node. The app
// imports them through the Bun workspace, so it bundles exactly what the
// tests ran.
import { Layer } from 'effect'
import { App } from 'effect-ui-nitro/playground/app.ts'
import { SearchCommands, SearchEngines } from 'effect-ui-nitro/playground/search.ts'
import { registerApp } from 'effect-ui-nitro/registerApp'
import { NoteSearch } from 'nitro-note-index/effect'
import { NoteSearchLive } from 'nitro-note-index/effect/live'

registerApp(
  App,
  // 54: the status bar's height on a recent iPhone. The playground does not read the safe area.
  natives => ({
    glassSupported: natives.glassSupported,
    topInset: 54,
    shaderSupport: natives.shaderSupport,
    // A new set of Tracking rounds each launch.
    seed: Date.now() % 1_000_000,
  }),
  // Search compares the native index with the same search run in JavaScript on the main thread.
  natives =>
    SearchCommands.pipe(
      Layer.provideMerge(SearchEngines.layer({ swift: NoteSearchLive, js: NoteSearch.mainThread({ now: natives.now }) })),
    ),
  { frameBudget: { budgetMs: 6 } },
)
