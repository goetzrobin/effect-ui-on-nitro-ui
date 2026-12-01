package com.margelo.nitro.noteindex

// The search rule in Kotlin. It follows src/reference.ts line for line, and
// fixtures/search-vectors.json checks that the two agree. This file uses only
// the Kotlin standard library, so its tests run on a plain JVM.

/** A note as the engine sees it, before indexing. */
class NoteInput(val id: String, val title: String, val body: String, val updatedAt: Double)

/** Words are Kotlin Strings, which compare and match prefixes by UTF-16 code units, as JavaScript does. */
class IndexedNote(
  val id: String,
  val updatedAt: Double,
  val titleWords: Array<String>,
  val bodyWords: Array<String>,
)

/** An index ready to search. [generation] says which `setNotes` call built it. */
class SearchIndex(val notes: Array<IndexedNote>, val generation: Int) {
  companion object {
    val EMPTY = SearchIndex(emptyArray(), 0)
  }
}

data class SearchOutcome(val ids: List<String>, val total: Int)

object NoteSearchEngine {
  /** The search asks whether to stop once every this many notes. */
  const val CHECK_EVERY = 256

  /** Lowercase, fold the final sigma, and split into runs of letters, marks and digits. */
  fun words(text: String): List<String> {
    // lowercase() uses Locale.ROOT, like JavaScript's toLowerCase().
    val lower = text.lowercase().replace('\u03C2', '\u03C3')
    val result = ArrayList<String>()
    val current = StringBuilder()
    var offset = 0
    while (offset < lower.length) {
      val codePoint = lower.codePointAt(offset)
      if (isWordCodePoint(codePoint)) {
        current.appendCodePoint(codePoint)
      } else if (current.isNotEmpty()) {
        result.add(current.toString())
        current.setLength(0)
      }
      offset += Character.charCount(codePoint)
    }
    if (current.isNotEmpty()) result.add(current.toString())
    return result
  }

  /** Unicode general categories L, M and N, the same as /[\p{L}\p{M}\p{N}]/u in JavaScript. */
  fun isWordCodePoint(codePoint: Int): Boolean =
    when (Character.getType(codePoint).toByte()) {
      Character.UPPERCASE_LETTER, Character.LOWERCASE_LETTER, Character.TITLECASE_LETTER,
      Character.MODIFIER_LETTER, Character.OTHER_LETTER,
      Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK,
      Character.DECIMAL_DIGIT_NUMBER, Character.LETTER_NUMBER, Character.OTHER_NUMBER,
      -> true
      else -> false
    }

  private fun sortedWords(text: String): Array<String> = words(text).toSortedSet().toTypedArray()

  /** Builds the index. Returns null when [shouldStop] says yes, which it is asked every 256 notes. */
  fun buildIndex(notes: List<NoteInput>, generation: Int, shouldStop: () -> Boolean = { false }): SearchIndex? {
    val indexed = ArrayList<IndexedNote>(notes.size)
    for ((position, note) in notes.withIndex()) {
      if (position % CHECK_EVERY == 0 && shouldStop()) return null
      indexed.add(IndexedNote(note.id, note.updatedAt, sortedWords(note.title), sortedWords(note.body)))
    }
    return SearchIndex(indexed.toTypedArray(), generation)
  }

  /** True when some word in [sorted] starts with [prefix]. Binary search for the first word not below it. */
  fun hasWordStartingWith(sorted: Array<String>, prefix: String): Boolean {
    var low = 0
    var high = sorted.size
    while (low < high) {
      val middle = (low + high) ushr 1
      if (sorted[middle] < prefix) low = middle + 1 else high = middle
    }
    return low < sorted.size && sorted[low].startsWith(prefix)
  }

  /** Runs the rule. Returns null when [shouldStop] says yes. It is asked before note 0, 256, 512 and so on. */
  fun search(index: SearchIndex, query: String, limit: Int, shouldStop: () -> Boolean = { false }): SearchOutcome? {
    val queryWords = words(query)
    if (queryWords.isEmpty()) return SearchOutcome(emptyList(), 0)
    val notes = index.notes
    val positions = ArrayList<Int>()
    val titleMatches = HashSet<Int>()
    for (position in notes.indices) {
      if (position % CHECK_EVERY == 0 && shouldStop()) return null
      val note = notes[position]
      var titleMatch = false
      var all = true
      for (queryWord in queryWords) {
        if (hasWordStartingWith(note.titleWords, queryWord)) {
          titleMatch = true
        } else if (!hasWordStartingWith(note.bodyWords, queryWord)) {
          all = false
          break
        }
      }
      if (all) {
        positions.add(position)
        if (titleMatch) titleMatches.add(position)
      }
    }
    val ranked = positions.sortedWith { a, b ->
      val aTitle = a in titleMatches
      val bTitle = b in titleMatches
      when {
        aTitle != bTitle -> if (aTitle) -1 else 1
        notes[a].updatedAt != notes[b].updatedAt -> notes[b].updatedAt.compareTo(notes[a].updatedAt)
        notes[a].id != notes[b].id -> notes[a].id.compareTo(notes[b].id)
        else -> a.compareTo(b)
      }
    }
    val count = limit.coerceAtLeast(0).coerceAtMost(ranked.size)
    return SearchOutcome(ranked.subList(0, count).map { notes[it].id }, ranked.size)
  }
}
