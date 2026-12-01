//
//  HybridNoteIndex.swift
//  NitroNoteIndex
//
//  The Nitro face of the pipeline. JavaScript calls every method on the main
//  thread. Listeners are stored and called only on the main thread, so a
//  listener that was removed is never called, and background code never
//  holds a JavaScript function.
//

internal import Foundation
internal import NitroModules

final class HybridNoteIndex: HybridNoteIndexSpec {
  private var pipeline: NoteSearchPipeline!
  // Main thread only.
  private var listeners: [Int: any Callback<SearchResults, Void>] = [:]
  private var nextListener = 0

  init(options: NoteIndexOptions?) throws {
    try super.init()
    let debounceMs = Int(options?.debounceMs ?? 40)
    let limit = Int(options?.limit ?? 50)
    pipeline = NoteSearchPipeline(debounceMs: debounceMs, limit: limit, deliveryQueue: .main) {
      [weak self] result in
      self?.emit(result)
    }
  }

  func setNotes(notes: [Note]) throws -> any Promise<Void> {
    let generation: Int
    do {
      generation = try pipeline.beginLoad()
    } catch {
      return .rejected(with: RuntimeError("NoteIndex is disposed."))
    }
    let pipeline = self.pipeline!
    // Nitro already copied the notes from JavaScript into `notes` on this thread.
    // Everything after that runs on a background queue.
    return .parallel(.global(qos: .userInitiated)) {
      let inputs = notes.map { NoteInput(id: $0.id, title: $0.title, body: $0.body, updatedAt: $0.updatedAt) }
      try pipeline.finishLoad(inputs, generation: generation)
    }
  }

  func setQuery(query: String) throws {
    do {
      try pipeline.setQuery(query)
    } catch {
      throw RuntimeError("NoteIndex is disposed.")
    }
  }

  func addResultsListener(listener: any Callback<SearchResults, Void>) throws -> ListenerSubscription {
    if pipeline.isDisposed { throw RuntimeError("NoteIndex is disposed.") }
    let id = nextListener
    nextListener += 1
    listeners[id] = listener
    return ListenerSubscription(
      remove: .native { [weak self] in
        // JavaScript calls remove() on the main thread. Dropping the callback here releases the JS function.
        self?.listeners.removeValue(forKey: id)
      })
  }

  func dispose() {
    pipeline.dispose()
    listeners.removeAll()
  }

  // Main thread, from the pipeline.
  private func emit(_ result: PipelineResult) {
    let results = SearchResults(
      query: result.query, ids: result.ids, total: Double(result.total), tookMs: result.tookMs,
      generation: Double(result.generation))
    for id in listeners.keys.sorted() {
      // A listener may remove another one while we call it.
      guard let listener = listeners[id] else { continue }
      do {
        // We are on the main thread, which is the JavaScript thread in Nitro UI, so callSync is allowed.
        try listener.callSync(results)
      } catch {
        // GlobalErrorHandler's ErrorSource cases live in a module Nitro imports
        // internally, so app modules cannot name them. Log instead.
        NSLog("NoteIndex: a results listener threw: %@", String(describing: error))
      }
    }
  }
}
