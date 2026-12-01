package com.margelo.nitro.noteindex

// Just enough JSON to read fixtures/search-vectors.json in a plain JVM test,
// with no library. Objects become Map, arrays List, numbers Double.
internal class TinyJson(private val text: String) {
  private var at = 0

  fun parse(): Any? = value().also { space() }

  private fun space() {
    while (at < text.length && text[at].isWhitespace()) at++
  }

  private fun value(): Any? {
    space()
    return when (val c = text[at]) {
      '{' -> obj()
      '[' -> arr()
      '"' -> str()
      't' -> { at += 4; true }
      'f' -> { at += 5; false }
      'n' -> { at += 4; null }
      else -> if (c == '-' || c.isDigit()) num() else error("Bad JSON at $at")
    }
  }

  private fun obj(): Map<String, Any?> {
    val map = LinkedHashMap<String, Any?>()
    at++
    space()
    if (text[at] == '}') { at++; return map }
    while (true) {
      space()
      val key = str()
      space()
      at++ // :
      map[key] = value()
      space()
      if (text[at++] == '}') return map
    }
  }

  private fun arr(): List<Any?> {
    val list = ArrayList<Any?>()
    at++
    space()
    if (text[at] == ']') { at++; return list }
    while (true) {
      list.add(value())
      space()
      if (text[at++] == ']') return list
    }
  }

  private fun str(): String {
    val out = StringBuilder()
    at++ // opening quote
    while (true) {
      val c = text[at++]
      when (c) {
        '"' -> return out.toString()
        '\\' -> {
          when (val e = text[at++]) {
            'n' -> out.append('\n')
            't' -> out.append('\t')
            'r' -> out.append('\r')
            'b' -> out.append('\b')
            'f' -> out.append('\u000C')
            'u' -> { out.append(text.substring(at, at + 4).toInt(16).toChar()); at += 4 }
            else -> out.append(e)
          }
        }
        else -> out.append(c)
      }
    }
  }

  private fun num(): Double {
    val start = at
    while (at < text.length && (text[at].isDigit() || text[at] in "+-.eE")) at++
    return text.substring(start, at).toDouble()
  }
}
