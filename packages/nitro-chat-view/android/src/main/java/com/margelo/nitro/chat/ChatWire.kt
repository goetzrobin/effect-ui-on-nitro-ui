package com.margelo.nitro.chat

import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

// The messages JavaScript sends, decoded from the JSON of src/wire.ts.
// test/sources.test.ts checks that every key in src/wire.ts is read here.

data class WireRun(val t: String, val bold: Boolean, val italic: Boolean, val code: Boolean, val href: String?)

sealed class WireBlock {
  data class Paragraph(val runs: List<WireRun>) : WireBlock()
  data class Heading(val level: Int, val runs: List<WireRun>) : WireBlock()
  data class ListBlock(val ordered: Boolean, val start: Int, val items: List<List<WireBlock>>) : WireBlock()
  data class Code(val lang: String, val code: String) : WireBlock()
  data class Quote(val blocks: List<WireBlock>) : WireBlock()
  object Rule : WireBlock()
  /** A kind this build does not know: drawn as nothing. */
  object Unknown : WireBlock()
}

/** A picked image or file; `w` and `h` are an image's pixels, 0 when unknown. */
data class WireAttachment(val id: String, val kind: String, val name: String, val size: Long, val uri: String, val w: Int, val h: Int) {
  val isImage: Boolean get() = kind == "image"
}

data class WireMessage(
  val id: String,
  val role: String,
  val status: String,
  val note: String,
  val blocks: List<WireBlock>,
  val attachments: List<WireAttachment> = emptyList(),
  /** `good`, `bad`, or empty. */
  val feedback: String = "",
) {
  val isUser: Boolean get() = role == "user"
  val isWaiting: Boolean get() = status == "waiting"
  val isDone: Boolean get() = status == "done"
}

data class WireTail(val keep: Int, val blocks: List<WireBlock>)

object ChatWire {
  private const val TAG = "NitroChatView"

  fun messages(json: String): List<WireMessage>? = read(json) {
    val array = JSONArray(json)
    (0 until array.length()).map { message(array.getJSONObject(it)) }
  }

  fun message(json: String): WireMessage? = read(json) { message(JSONObject(json)) }

  fun tail(json: String): WireTail? = read(json) {
    val obj = JSONObject(json)
    WireTail(obj.optInt("keep", 0), blocks(obj.optJSONArray("blocks")))
  }

  fun attachments(json: String): List<WireAttachment>? = read(json) { attachments(JSONArray(json)) }

  /** Keeps the first `keep` blocks and puts the tail's blocks after them, as applyOps in src/wire.ts does. */
  fun apply(tail: WireTail, message: WireMessage): WireMessage {
    val kept = tail.keep.coerceIn(0, message.blocks.size)
    return message.copy(blocks = message.blocks.take(kept) + tail.blocks)
  }

  private fun <T> read(json: String, decode: () -> T): T? =
    try {
      decode()
    } catch (error: Exception) {
      Log.e(TAG, "Could not read ${json.take(80)}: ${error.message}")
      null
    }

  private fun message(obj: JSONObject) = WireMessage(
    id = obj.getString("id"),
    role = obj.optString("role", "assistant"),
    status = obj.optString("status", "done"),
    note = obj.optString("note", ""),
    blocks = blocks(obj.optJSONArray("blocks")),
    attachments = attachments(obj.optJSONArray("att")),
    feedback = obj.optString("fb", ""),
  )

  private fun attachments(array: JSONArray?): List<WireAttachment> =
    if (array == null) emptyList()
    else (0 until array.length()).map {
      val item = array.getJSONObject(it)
      WireAttachment(
        id = item.optString("id", ""),
        kind = item.optString("kind", "file"),
        name = item.optString("name", ""),
        size = item.optLong("size", 0),
        uri = item.optString("uri", ""),
        w = item.optInt("w", 0),
        h = item.optInt("h", 0),
      )
    }

  private fun blocks(array: JSONArray?): List<WireBlock> =
    if (array == null) emptyList() else (0 until array.length()).map { block(array.getJSONObject(it)) }

  private fun runs(array: JSONArray?): List<WireRun> =
    if (array == null) emptyList()
    else (0 until array.length()).map {
      val run = array.getJSONObject(it)
      WireRun(
        t = run.optString("t", ""),
        bold = run.optInt("b", 0) == 1,
        italic = run.optInt("i", 0) == 1,
        code = run.optInt("c", 0) == 1,
        href = if (run.has("h")) run.getString("h") else null,
      )
    }

  private fun block(obj: JSONObject): WireBlock =
    when (obj.optString("k")) {
      "p" -> WireBlock.Paragraph(runs(obj.optJSONArray("runs")))
      "h" -> WireBlock.Heading(obj.optInt("level", 1), runs(obj.optJSONArray("runs")))
      "list" -> {
        val items = obj.optJSONArray("items")
        WireBlock.ListBlock(
          ordered = obj.optBoolean("ordered", false),
          start = obj.optInt("start", 1),
          items = if (items == null) emptyList() else (0 until items.length()).map { blocks(items.getJSONArray(it)) },
        )
      }
      "code" -> WireBlock.Code(obj.optString("lang", ""), obj.optString("code", ""))
      "quote" -> WireBlock.Quote(blocks(obj.optJSONArray("blocks")))
      "rule" -> WireBlock.Rule
      else -> WireBlock.Unknown
    }
}
