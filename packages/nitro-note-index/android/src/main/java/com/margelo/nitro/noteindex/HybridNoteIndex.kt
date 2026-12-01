package com.margelo.nitro.noteindex

// The Nitro face of the pipeline. JavaScript calls every method on the main
// thread. Listeners are stored and called only on the main thread, so a
// listener that was removed is never called, and background code never holds
// a JavaScript function.

import android.os.Handler
import android.os.Looper
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.ErrorSource
import com.margelo.nitro.core.GlobalErrorHandler
import com.margelo.nitro.core.Promise
import com.margelo.nitro.core.callSync

class HybridNoteIndex(options: NoteIndexOptions?) : HybridNoteIndexSpec() {
  private val main = Handler(Looper.getMainLooper())

  // Main thread only.
  private val listeners = LinkedHashMap<Int, Callback<(SearchResults) -> Unit>>()
  private var nextListener = 0

  private val pipeline = NoteSearchPipeline(
    debounceMs = (options?.debounceMs ?: 40.0).toLong(),
    limit = (options?.limit ?: 50.0).toInt(),
    postToMain = { task -> main.post(task) },
    deliver = { result -> emit(result) },
  )

  override fun setNotes(notes: Array<Note>): Promise<Unit> {
    val generation = try {
      pipeline.beginLoad()
    } catch (error: NoteIndexDisposedException) {
      return Promise.rejected(error)
    }
    // Nitro already copied the notes from JavaScript into `notes` on this thread.
    // Everything after that runs on a background thread.
    return Promise.parallel {
      val inputs = notes.map { NoteInput(it.id, it.title, it.body, it.updatedAt) }
      pipeline.finishLoad(inputs, generation)
    }
  }

  override fun setQuery(query: String) {
    pipeline.setQuery(query)
  }

  override fun addResultsListener(listener: Callback<(results: SearchResults) -> Unit>): ListenerSubscription {
    if (pipeline.isDisposed) throw NoteIndexDisposedException()
    val id = nextListener++
    listeners[id] = listener
    val remove: Callback<() -> Unit> = Callback.native {
      // JavaScript calls remove() on the main thread. Dropping the callback lets it be released.
      listeners.remove(id)
      Unit
    }
    return ListenerSubscription(remove)
  }

  override fun dispose() {
    pipeline.dispose()
    listeners.clear()
    super.dispose()
  }

  // Main thread, from the pipeline.
  private fun emit(result: PipelineResult) {
    val results = SearchResults(
      result.query,
      result.ids.toTypedArray(),
      result.total.toDouble(),
      result.tookMs,
      result.generation.toDouble(),
    )
    for (id in listeners.keys.toList()) {
      // A listener may remove another one while we call it.
      val listener = listeners[id] ?: continue
      try {
        // We are on the main thread, which is the JavaScript thread in Nitro UI, so callSync is allowed.
        listener.callSync(results)
      } catch (error: Throwable) {
        GlobalErrorHandler.reportError(ErrorSource.JS_CALLBACK, error)
      }
    }
  }

  companion object : HybridNoteIndexSpec.Companion {
    override fun constructor(options: NoteIndexOptions?) = HybridNoteIndex(options)
  }
}
