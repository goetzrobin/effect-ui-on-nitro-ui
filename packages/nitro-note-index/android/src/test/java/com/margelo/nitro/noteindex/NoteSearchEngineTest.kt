package com.margelo.nitro.noteindex

import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Test

/** Finds fixtures/search-vectors.json, which the TypeScript reference wrote. */
internal fun fixtureFile(): File {
  System.getProperty("noteindex.fixture")?.let { return File(it) }
  var dir: File? = File(System.getProperty("user.dir")).absoluteFile
  while (dir != null) {
    for (candidate in listOf("fixtures/search-vectors.json", "packages/nitro-note-index/fixtures/search-vectors.json")) {
      val file = File(dir, candidate)
      if (file.isFile) return file
    }
    dir = dir.parentFile
  }
  error("Cannot find fixtures/search-vectors.json. Set -Dnoteindex.fixture=<path>.")
}

class NoteSearchEngineTest {
  @Suppress("UNCHECKED_CAST")
  @Test
  fun everyFixtureCaseMatchesTheTypeScriptReference() {
    val fixture = TinyJson(fixtureFile().readText()).parse() as Map<String, Any?>
    val notes = (fixture["notes"] as List<Map<String, Any?>>).map {
      NoteInput(it["id"] as String, it["title"] as String, it["body"] as String, it["updatedAt"] as Double)
    }
    val cases = fixture["cases"] as List<Map<String, Any?>>
    assertTrue(cases.size > 20)
    val index = NoteSearchEngine.buildIndex(notes, 1)!!
    for (case in cases) {
      val query = case["query"] as String
      val limit = (case["limit"] as Double).toInt()
      val expected = case["expected"] as Map<String, Any?>
      val outcome = NoteSearchEngine.search(index, query, limit)!!
      assertEquals(expected["ids"] as List<String>, outcome.ids, "query: $query")
      assertEquals((expected["total"] as Double).toInt(), outcome.total, "query: $query")
    }
  }

  @Test
  fun wordsLowercaseFoldTheFinalSigmaAndKeepAccents() {
    assertEquals(listOf("don", "t", "οδοσ", "cafe\u0301"), NoteSearchEngine.words("Don't ΟΔΟΣ cafe\u0301"))
  }

  @Test
  fun theSearchStopsWhenAsked() {
    val notes = (0 until 2000).map { NoteInput("n$it", "Same", "", 0.0) }
    val index = NoteSearchEngine.buildIndex(notes, 1)!!
    var checks = 0
    assertNull(NoteSearchEngine.search(index, "same", 50) { ++checks > 2 })
    assertEquals(3, checks)
  }
}
