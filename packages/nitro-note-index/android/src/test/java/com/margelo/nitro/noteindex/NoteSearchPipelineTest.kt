package com.margelo.nitro.noteindex

import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import org.junit.Test

/**
 * These use real time with short waits. A single thread stands in for the
 * main thread.
 */
class NoteSearchPipelineTest {
  private val main = Executors.newSingleThreadExecutor()
  private val received = mutableListOf<PipelineResult>()

  private fun pipeline(debounceMs: Long = 30) =
    NoteSearchPipeline(debounceMs, 50, postToMain = { main.execute(it) }, deliver = { received.add(it) })

  /** Reads what was delivered, on the stand-in main thread. */
  private fun results(): List<PipelineResult> = main.submit<List<PipelineResult>> { received.toList() }.get()

  private fun onMain(block: () -> Unit) = main.submit(block).get()

  private fun pause(ms: Long) = Thread.sleep(ms)

  private fun load(pipeline: NoteSearchPipeline, notes: List<NoteInput>) =
    pipeline.finishLoad(notes, pipeline.beginLoad())

  private val notes = listOf(NoteInput("a", "Apple pie", "", 2.0), NoteInput("b", "Banana bread", "apple", 1.0))

  private fun done(pipeline: NoteSearchPipeline) {
    onMain { pipeline.dispose() }
    main.shutdown()
    main.awaitTermination(1, TimeUnit.SECONDS)
  }

  @Test
  fun rapidQueriesDeliverOnlyTheLatest() {
    val pipeline = pipeline()
    load(pipeline, notes)
    for (query in listOf("a", "ap", "app", "appl", "apple")) {
      onMain { pipeline.setQuery(query) }
      pause(5)
    }
    pause(300)
    assertEquals(listOf("apple"), results().map { it.query })
    assertEquals(listOf("a", "b"), results().first().ids)
    assertEquals(1, results().first().generation)
    done(pipeline)
  }

  @Test
  fun nothingIsDeliveredBeforeTypingStops() {
    val pipeline = pipeline(debounceMs = 200)
    load(pipeline, notes)
    onMain { pipeline.setQuery("apple") }
    pause(50)
    assertTrue(results().isEmpty())
    pause(400)
    assertEquals(1, results().size)
    done(pipeline)
  }

  @Test
  fun twoQueriesAtOnceDeliverOnlyTheNewer() {
    // 20,000 notes make the search slow enough to be caught while it runs.
    val many = (0 until 20_000).map { NoteInput("n$it", "Apple $it", "pie and more apple words", it.toDouble()) }
    val pipeline = pipeline(debounceMs = 0)
    load(pipeline, many)
    onMain {
      pipeline.setQuery("apple")
      pipeline.setQuery("pie")
    }
    pause(1000)
    assertEquals(listOf("pie"), results().map { it.query })
    done(pipeline)
  }

  @Test
  fun aLoadSearchesTheLatestQueryAgainOnTheNewIndex() {
    val pipeline = pipeline()
    load(pipeline, notes)
    onMain { pipeline.setQuery("kiwi") }
    pause(300)
    load(pipeline, listOf(NoteInput("k", "Kiwi", "", 0.0)))
    pause(300)
    assertEquals(listOf(emptyList(), listOf("k")), results().map { it.ids })
    assertEquals(listOf(1, 2), results().map { it.generation })
    done(pipeline)
  }

  @Test
  fun anOlderLoadFinishingLateIsNotUsed() {
    val pipeline = pipeline()
    val first = pipeline.beginLoad()
    val second = pipeline.beginLoad()
    pipeline.finishLoad(listOf(NoteInput("new", "Kiwi", "", 0.0)), second)
    pipeline.finishLoad(listOf(NoteInput("old", "Kiwi", "", 0.0)), first)
    onMain { pipeline.setQuery("kiwi") }
    pause(300)
    assertEquals(listOf(listOf("new")), results().map { it.ids })
    done(pipeline)
  }

  @Test
  fun nothingIsDeliveredAfterDisposeAndCallsThrow() {
    val pipeline = pipeline()
    load(pipeline, notes)
    onMain {
      pipeline.setQuery("apple")
      pipeline.dispose()
    }
    pause(300)
    assertTrue(results().isEmpty())
    assertFailsWith<NoteIndexDisposedException> { pipeline.setQuery("x") }
    assertFailsWith<NoteIndexDisposedException> { pipeline.beginLoad() }
    main.shutdown()
  }
}
