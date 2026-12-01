package com.margelo.nitro.noteindex

// The reactive part, with coroutines and Flow and without Nitro, so it can be tested alone.
//
//   setQuery (main thread)
//     -> a conflated channel of requests (only the newest waits)
//     -> debounce
//     -> mapLatest: a newer request cancels the older search
//     -> flowOn(Dispatchers.Default): the search runs on a background thread
//     -> post to the main thread
//     -> deliver only if the request is still the latest and nothing was disposed
//
// Every setQuery and setNotes takes a new token. A search stops at its next
// check once its token is old or its coroutine is cancelled, and an old token
// is never delivered.

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.job
import kotlin.coroutines.coroutineContext

class QueryRequest(val token: Int, val text: String)

/** One result, before it becomes Nitro's SearchResults. */
class PipelineResult(
  val token: Int,
  val query: String,
  val ids: List<String>,
  val total: Int,
  val tookMs: Double,
  val generation: Int,
)

class NoteIndexDisposedException : IllegalStateException("NoteIndex is disposed.")

@OptIn(FlowPreview::class, ExperimentalCoroutinesApi::class)
class NoteSearchPipeline(
  debounceMs: Long,
  limit: Int,
  /** Runs a task on the delivery thread: the main thread in the app. */
  private val postToMain: (Runnable) -> Unit,
  private val deliver: (PipelineResult) -> Unit,
  workDispatcher: CoroutineDispatcher = Dispatchers.Default,
) {
  private val limit = limit.coerceAtLeast(0)
  private val requests = Channel<QueryRequest>(Channel.CONFLATED)
  private val scope = CoroutineScope(SupervisorJob() + workDispatcher)

  // Shared between threads. Read and written only while holding `lock`.
  private val lock = Any()
  private var token = 0
  private var latestQuery: String? = null
  private var index = SearchIndex.EMPTY
  private var lastGeneration = 0
  private var disposed = false

  init {
    requests
      .receiveAsFlow()
      .debounce(debounceMs.coerceAtLeast(0))
      .mapLatest { request -> run(request) }
      .flowOn(workDispatcher)
      .onEach { result -> if (result != null) postToMain(Runnable { deliverIfLatest(result) }) }
      .launchIn(scope)
  }

  val isDisposed: Boolean
    get() = synchronized(lock) { disposed }

  /** Any thread. Throws after dispose. */
  fun setQuery(text: String) {
    val request = synchronized(lock) {
      if (disposed) throw NoteIndexDisposedException()
      token += 1
      latestQuery = text
      QueryRequest(token, text)
    }
    requests.trySend(request)
  }

  /** Starts a load: takes a generation and drops any search in flight. Throws after dispose. */
  fun beginLoad(): Int = synchronized(lock) {
    if (disposed) throw NoteIndexDisposedException()
    token += 1
    lastGeneration += 1
    lastGeneration
  }

  /**
   * Builds the index on the calling thread, which should be a background thread.
   * Uses it only if no later load began. Throws after dispose, also while building.
   */
  fun finishLoad(notes: List<NoteInput>, generation: Int) {
    val built = NoteSearchEngine.buildIndex(notes, generation) { isDisposed }
      ?: throw NoteIndexDisposedException()
    val request = synchronized(lock) {
      if (disposed) throw NoteIndexDisposedException()
      if (generation != lastGeneration) return
      index = built
      val query = latestQuery ?: return
      token += 1
      QueryRequest(token, query)
    }
    requests.trySend(request)
  }

  /** Stops all work. Nothing is delivered after it returns, when called on the delivery thread. */
  fun dispose() {
    synchronized(lock) {
      disposed = true
      token += 1
    }
    requests.close()
    scope.cancel()
  }

  private fun isLatest(requestToken: Int): Boolean = synchronized(lock) { !disposed && requestToken == token }

  private suspend fun run(request: QueryRequest): PipelineResult? {
    val job = coroutineContext.job
    val index = synchronized(lock) { index }
    val start = System.nanoTime()
    val outcome = NoteSearchEngine.search(index, request.text, limit) {
      // mapLatest cancels this coroutine when a newer request comes: ensureActive throws then.
      job.ensureActive()
      !isLatest(request.token)
    } ?: return null
    val tookMs = (System.nanoTime() - start) / 1_000_000.0
    return PipelineResult(request.token, request.text, outcome.ids, outcome.total, tookMs, index.generation)
  }

  private fun deliverIfLatest(result: PipelineResult) {
    // On the main thread. setQuery runs there too, so no newer query can slip in before `deliver`.
    if (isLatest(result.token)) deliver(result)
  }
}
