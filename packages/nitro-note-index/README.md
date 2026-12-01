# nitro-note-index

A Nitro module for Nitro UI that searches notes off the main thread, and an
Effect service on top of it.

## Why it exists

In Nitro UI, Hermes runs on the main thread and calls UIKit and Android
Views directly. There is no second JavaScript thread. A JavaScript turn longer
than one frame (16 ms, or 8 ms at 120 Hz) makes the screen stutter.

Searching 50,000 notes on every key press takes 10 to 35 ms in Node on a
desktop (see "Timings" below), and Hermes on a phone is slower. So the
search runs in Swift and Kotlin on a background thread. JavaScript only says
what the latest query is, and gets results back.

## The search rule

The same rule is written three times: `src/reference.ts` (TypeScript),
`ios/NoteSearchEngine.swift` and
`android/src/main/java/com/margelo/nitro/noteindex/NoteSearchEngine.kt`.
`fixtures/search-vectors.json` holds 412 notes and 36 queries with their
expected answers, made from the TypeScript. The Swift and Kotlin tests read
the same file.

1. Lowercase the text, then turn every final sigma (ς) into σ.
2. A word is a run of letters, marks and digits (Unicode categories L, M
   and N). Everything else separates words. "Don't e-mail" is the words
   `don`, `t`, `e`, `mail`.
3. An empty query, or one with no words, matches nothing (total 0).
4. A note matches when every query word is the start of some word in its
   title or body. "cat" finds "category" but not "concatenate".
5. Title matches come first: notes where at least one query word starts a
   title word. Then notes that match in the body only.
6. Within each group: newer `updatedAt` first, then `id` compared by UTF-16
   code units (so "B" comes before "a"), then the order the notes were given.
7. Return the first `limit` ids and the total number of matches.

There is no Unicode normalization. "é" as one code point and "e" followed by
a combining accent are different letters, in all three languages.

The index keeps each note's title words and body words sorted. Each query
word is a binary search in each note, so a search reads every note but not
every word. The search checks every 256 notes whether it should stop.

## How it works

```
JavaScript (main thread)              native
------------------------              ------
setQuery("app")   --- token 7 --->    requests
setQuery("appl")  --- token 8 --->       |  debounce 40 ms (background)
setQuery("apple") --- token 9 --->       |  only token 9 gets through
                                         v
                                      search on a background thread
                                         |  a newer request cancels it
                                         |  (switchToLatest / mapLatest),
                                         |  and it stops at its next check
                                         v
                                      hop to the main thread
                                         |  still token 9? not disposed?
listener(results) <---- callSync --------+
```

- Every `setQuery` and every `setNotes` takes a new token. A result whose
  token is not the latest is never delivered, even when the text is the
  same. So a search for "app" that finishes after "apple" was typed is
  dropped, even inside the debounce window.
- `setNotes` copies the notes, builds the new index on a background thread,
  and drops any search in flight. When the index is ready, the latest query
  (if there was one) is searched again. If a later `setNotes` began first,
  the older index is thrown away and its promise still resolves.
- Listeners live in a map that only the main thread touches. The main thread
  checks the token and that the listener is still there, then calls it with
  `callSync`. Background code never holds a JavaScript function.
- `dispose()` stops all work, drops the listeners, and makes every later call
  throw (`setNotes` returns a rejected promise).

Swift (`ios/NoteSearchPipeline.swift`) uses Combine: a `PassthroughSubject`
fed on one serial queue, `debounce` on that queue, `map` to a `Future` that
searches on a global queue, `switchToLatest`, and `receive(on: .main)`.
Cancelling the inner publisher sets a flag the search checks.

Kotlin (`NoteSearchPipeline.kt`) uses a conflated `Channel`, `debounce`,
`mapLatest`, `flowOn(Dispatchers.Default)`, and posts results to the main
`Looper`. The search calls `ensureActive()` at each check, so `mapLatest`
stops it.

## API

```ts
import { NoteIndex } from 'nitro-note-index'

const index = new NoteIndex({ debounceMs: 40, limit: 50 }) // both optional
await index.setNotes(notes) // Note: { id, title, body, updatedAt }
const subscription = index.addResultsListener((results) => {
  // { query, ids, total, tookMs, generation }
})
index.setQuery('apple') // returns at once
subscription.remove()
index.dispose()
```

- `debounceMs` (default 40) and `limit` (default 50) are set once, in the
  constructor.
- `results.tookMs` is the time the search took on the background thread.
- `results.generation` says which `setNotes` call built the index that was
  searched: 1 for the first, 2 for the second, and 0 before any.
- An empty query is delivered too, with no ids, so a screen can clear its
  list.

Other entry points:

| Import | What it is |
|---|---|
| `nitro-note-index/reference` | The search rule in TypeScript |
| `nitro-note-index/generate` | `generateNotes(count, seed)`: realistic notes, the same for the same seed |
| `nitro-note-index/testing` | `FakeNoteIndex`, `TestClock`, `realClock` |
| `nitro-note-index/main-thread` | `MainThreadNoteIndex`: the same rules, searching in JavaScript on the calling thread |
| `nitro-note-index/effect` | `NoteSearch`, `NoteSearch.mainThread(options)`, `NoteSearch.Test`, `TestNoteIndex`, `results` |
| `nitro-note-index/effect/live` | `NoteSearchLive`, `makeNoteSearchLive(options)` |

`FakeNoteIndex` has the same interface and the same rules, with the
reference search and a clock you control. It is not more forgiving than the
native code: listeners are never called inside `setQuery`, an older token is
never delivered, and calls after `dispose` throw. Give it `searchMs` and
`buildMs` to pretend that work takes time. With `realClock` it also works as a
JavaScript fallback when the native module is missing, but then the search
runs on the main thread.

## Add it to a Nitro UI app

From Nitro UI 0.2.0's `docs/content/docs/native-modules.mdx` and its CLI
(`packages/nitro-ui-cli/src/nativeModules.ts`):

1. Add the package to the app's `dependencies`. The CLI finds every
   dependency with a `nitro.json` whose `environment` is `bare`. In this
   repository the app depends on it as `workspace:*`.
2. Its `nitro-core` must be the same version as the SDK's:
   `1.0.0-alpha.nightly.137.gd4793c40b8b8` for Nitro UI 0.2.0. The CLI
   refuses a different one.
3. Run `bun run nitro-ui prepare` from the app, then build. Preparation runs
   Nitrogen on `src/NoteIndex.nitro.ts`, links `Package.swift` for iOS (as
   `.nitro/native/app-nitronoteindex`), and adds
   `android/src/main/java` and the generated Kotlin to the Android build.
   No Activity initializer is needed.

`Package.swift` is a copy of Nitro UI's module template. The generated
bindings in `nitrogen/generated/` are checked in so the Swift and Kotlin
signatures can be read here. `bun run specs` makes them again.

## Use it from Effect

`NoteSearch` is a `Context.Service`:

```ts
interface NoteSearchShape {
  load: (notes: ReadonlyArray<Note>) => Effect<void, NoteSearchError>
  query: (text: string) => Effect<void>
  results: Stream<SearchResults>
}
```

- Each run of `results` adds a listener when it starts and removes it when
  it ends, fails or is interrupted. If a reader falls behind, at most 16
  results wait, and the oldest is dropped first.
- The layer disposes the module when its scope closes.
- `NoteSearchLive` (from `nitro-note-index/effect/live`) is the native
  layer. It lives apart so that tests never load `nitro-core`.
- `NoteSearch.mainThread(options)` runs the reference search in
  JavaScript, on the thread that calls it, with the same debounce and
  limit, and measures `tookMs`. It is there to compare with the native
  layer: on a phone it holds the main thread for each search.
- `NoteSearch.Test` runs on `FakeNoteIndex` with a `TestClock`, and also
  provides `TestNoteIndex` (`{ fake, clock }`) so a test can move time and
  read `fake.listenerCount`.

The playground's Search screen
(`packages/effect-ui-nitro/playground/search.ts`) is a working example: it
sends each key press with `query`, reads `results` in a Subscription, and
keeps only results for the text the field shows.

Provide `NoteSearchLive` (or `NoteSearch.Test`) in the app's layer, and call
`load` once with the notes, for example `load(generateNotes(50_000))`.

## Tests

| What | Where | How to run | Ran here |
|---|---|---|---|
| Reference search, generator, shared vectors, fake, Effect service: 50 tests | `test/` | `bun run test` (Vitest, Node) | Yes, all pass |
| Kotlin engine against the shared vectors, and the Flow pipeline: 9 tests | `android/src/test/java/...` | `KOTLIN_HOME=... tests/kotlin-jvm/run.sh` | Yes, all pass |
| `HybridNoteIndex.kt` type-checked against Nitro's own Kotlin and the generated bindings | `tests/kotlin-jvm/run.sh`, step 1 | same | Yes, compiles |
| Swift engine against the shared vectors, and the Combine pipeline: 8 tests | `tests/swift` | `cd tests/swift && swift test` on a Mac | No |

The tests were written before the code they test. Where they passed at once,
the code was broken on purpose to see them fail: the fake without its token
check and listener check (4 tests went red), the Effect service without its
two finalizers (4 red), the Kotlin engine without the sigma fold (2 red),
the Kotlin pipeline using an older load (1 red), the TypeScript without the
sigma fold (3 red).

`tests/kotlin-jvm` holds small compile-only stand-ins for the few Android,
fbjni and JUnit names involved. JUnit and Maven Central could not be reached
here; the Kotlin compiler from GitHub bundles `kotlinx-coroutines` and
`kotlin.test`, which the tests use. The stand-ins are never run in an app.

## What was not verified

- The Swift code (`ios/`) has run inside the playground app on the iOS
  simulator, not yet on a phone. `tests/swift` was not run.
- The Kotlin ran on a desktop JVM, without Android, fbjni or Hermes. The
  Android app was not built.
- Nitro converts the `notes` array from JavaScript to Swift or Kotlin
  synchronously, on the main thread, before the background build starts.
  For 50,000 notes this one copy may itself take longer than a frame. It was
  not measured.

## Timings

`bun run timings`: the TypeScript reference in Node 22 on a desktop CPU,
50,000 notes from `generateNotes(50_000)`, median of 5 runs for the build
and 15 for each search. This is JavaScript with a JIT. It is not the Swift
or Kotlin code and not a phone, where Hermes has no JIT. It is only a rough
guide to how much work leaves the main thread.

| Step | Median ms | Matches |
|---|---|---|
| Build the index | 969 | |
| 1 word: "m" | 32.3 | 43,655 |
| 1 word: "meet" | 34.8 | 37,398 |
| 1 word: "coffee" | 16.5 | 6,544 |
| 1 word: "zürich" | 10.9 | 2,066 |
| 2 words: "meeting agenda" | 26.0 | 18,428 |
| 2 words: "coffee mil" | 13.8 | 1,033 |
| 2 words: "tr pla" | 19.9 | 12,674 |
| 3 words: "plan budget review" | 20.5 | 2,061 |
| 3 words: "the run knee" | 14.1 | 188 |
| 3 words: "c d e" | 29.8 | 19,459 |

Every search is longer than a 16 ms frame or close to it, and the build
takes about a second.

## Threads and callbacks in Nitro: what the source says

Read in Nitro UI 0.2.0 (`8610446`) and `nitro-core` /
`nitrogen` `1.0.0-alpha.nightly.137.gd4793c40b8b8` (the npm packages of
Nitro commit `d4793c4`).

**1. Which thread runs a JavaScript callback that native code calls from a
background thread?** Nitro hops for you, but only for the async calls.
`callAndForget` and `callAsync` queue the call on the runtime's `Dispatcher`
(`nitro-core/native/cpp/include/NitroModules/Callback.hpp`,
`JSCallback::callAsyncAndForget` and `callAsync`, which use
`dispatcher->runAsync`). `callSync` must already be on that thread; it asserts
so under `NITRO_DEBUG` (same file, `JSCallback::callSync`). In Nitro UI the
Dispatcher is the main thread: on iOS `NitroUIDispatcher::runAsync` uses
`dispatch_async(dispatch_get_main_queue())` and `isOnDispatcher` is
`ThreadUtils::isUIThread()`
(`packages/nitro-ui-runtime/Sources/NitroUIRuntimeCxx/NitroUIDispatcher.cpp`);
on Android `AndroidDispatcher` runs on the thread that made the runtime, the
main Looper (`packages/nitro-ui-runtime/android/src/main/cpp/AndroidDispatcher.cpp`).
A promise returned to JavaScript is settled on the same Dispatcher
(`JSIConverter+Promise.hpp`). This module hops to the main thread itself
anyway, so it can check the token and the listener map there before it
calls, and then uses `callSync`. An async call queued from a background
thread could not be taken back after `remove()`.

**2. How a callback's lifetime and release work.** A JavaScript function
passed to native code is kept as a `BorrowingReference<jsi::Function>`, a
reference-counted handle registered in the runtime's `JSICache`
(`JSICache.hpp`, `makeShared`). Each copy of the `Callback` adds a count. When
the last copy goes, the `jsi::Function` is deleted on whatever thread drops
it (`BorrowingReference.hpp`, `release` and `forceDestroyValue`). When the
runtime is torn down, the cache destroys every value it still holds, so a
late call fails with "the underlying `jsi::Function`/`jsi::Runtime` has
already been destroyed" or "the underlying `Dispatcher` has already been
destroyed" instead of touching freed memory (`Callback.hpp`). A queued
`callAndForget` keeps its own copy until it runs. In Swift the `Callback` is
a value; it is released when the last Swift copy goes. In Kotlin it is an
object holding fbjni `HybridData` (`nitro-core/.../CxxCallback.kt` and the
generated `Callback_void_SearchResults.kt`), so the C++ side is freed when
the garbage collector collects the Kotlin object, on a thread and at a time
the module does not choose. This module stores listeners only on the main
thread and drops them in `remove()` and `dispose()`, which JavaScript calls
on the main thread, and never copies them to background code. Nothing is
called after `remove()`. On Android the final free still waits for the
garbage collector.

**3. The Swift and Kotlin APIs.**

- Swift `Promise`: Nitrogen generates factories on `any Promise<T>`:
  `.pending()`, `.resolved(with:)`, `.rejected(with:)`,
  `.async(priority) { ... }` (a Swift `Task`) and
  `.parallel(queue) { ... }` (a `DispatchQueue`, default `.global()`)
  (`nitrogen/src/syntax/swift/SwiftPromise.ts`; used in
  `packages/nitro-ui-renderer/.../NativeImage.swift` as
  `.parallel(.global(qos: .userInitiated))`). A promise has `resolve(result:)`,
  `reject(error:)` and listeners (`nitro-core/native/apple/core/Promise.swift`).
- Swift `Callback`: `any Callback<Arguments, Return>` with `callSync`,
  `callAsync` and `callAndForget`, and `.native { ... }` to make one from a
  Swift closure (`nitro-core/native/apple/core/Callback.swift`). Errors
  nobody receives go to `GlobalErrorHandler.reportError(source:error:)`.
- Kotlin `Promise<T>`: `Promise.async(scope) { ... }` (coroutine, default
  `Dispatchers.Default`), `Promise.parallel(executor) { ... }` (default
  `Dispatchers.IO`), `Promise.resolved`, `Promise.rejected`, or `Promise()`
  with `resolve` and `reject`
  (`nitro-core/native/android/src/main/java/com/margelo/nitro/core/Promise.kt`).
- Kotlin `Callback<(A) -> R>`: `callSync`, `callAsync` and `callAndForget` as
  extension functions, and `Callback.native { ... }`
  (`Callback.kt`, `CallbackExtensions.kt` in the same folder).
- Listener pattern: a method that takes a callback and returns
  `ListenerSubscription { remove: () => void }`, as in Nitro UI's
  `Appearance.addOnColorSchemeChangedListener`
  (`packages/nitro-ui-renderer/src/specs/Appearance.nitro.ts`,
  `HybridAppearance.swift`, `HybridAppearance.kt`). This module declares its
  own `ListenerSubscription` with the same shape, as Nitrogen makes one per
  module.
- `dispose()` is part of every HybridObject. It is not declared in the spec;
  `HybridNoteIndex` overrides it (Kotlin calls `super.dispose()`).
