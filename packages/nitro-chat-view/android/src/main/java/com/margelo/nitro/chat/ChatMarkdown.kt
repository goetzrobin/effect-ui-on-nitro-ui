package com.margelo.nitro.chat

import android.graphics.Color
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.style.AbsoluteSizeSpan
import android.text.style.BackgroundColorSpan
import android.text.style.ClickableSpan
import android.text.style.ForegroundColorSpan
import android.text.style.LeadingMarginSpan
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.text.style.UnderlineSpan
import android.view.View

// A message's blocks as what a row draws: runs of text as one
// SpannableStringBuilder each, and code blocks and rules as their own pieces.

sealed class ChatPiece {
  data class Text(val text: CharSequence) : ChatPiece()
  data class Code(val lang: String, val code: String) : ChatPiece()
  object Rule : ChatPiece()
}

class ChatMarkdown(private val color: Int, private val linkColor: Int, private val density: Float, private val onLink: (String) -> Unit) {
  private val pieces = mutableListOf<ChatPiece>()
  private var text = SpannableStringBuilder()

  fun pieces(blocks: List<WireBlock>): List<ChatPiece> {
    pieces.clear()
    text = SpannableStringBuilder()
    blocks.forEach { add(it, depth = 0, quote = 0, marker = null) }
    flush()
    return pieces.toList()
  }

  private fun flush() {
    if (text.isNotEmpty()) pieces.add(ChatPiece.Text(text))
    text = SpannableStringBuilder()
  }

  private fun newParagraph() {
    if (text.isNotEmpty()) text.append("\n")
  }

  private fun add(block: WireBlock, depth: Int, quote: Int, marker: String?) {
    when (block) {
      is WireBlock.Paragraph -> {
        newParagraph()
        appendRuns(block.runs, sizeSp = 16, bold = false, depth = depth, quote = quote, marker = marker)
      }
      is WireBlock.Heading -> {
        newParagraph()
        val size = if (block.level <= 1) 22 else if (block.level == 2) 19 else 17
        appendRuns(block.runs, sizeSp = size, bold = true, depth = depth, quote = quote, marker = marker)
      }
      is WireBlock.ListBlock -> block.items.forEachIndexed { index, item ->
        val mark = if (block.ordered) "${block.start + index}." else "•"
        item.forEachIndexed { at, inner -> add(inner, depth + 1, quote, if (at == 0) mark else null) }
      }
      is WireBlock.Code -> {
        flush()
        pieces.add(ChatPiece.Code(block.lang, block.code))
      }
      is WireBlock.Quote -> block.blocks.forEach { add(it, depth, quote + 1, marker) }
      WireBlock.Rule -> {
        flush()
        pieces.add(ChatPiece.Rule)
      }
      WireBlock.Unknown -> Unit
    }
  }

  private fun appendRuns(runs: List<WireRun>, sizeSp: Int, bold: Boolean, depth: Int, quote: Int, marker: String?) {
    val start = text.length
    val indent = ((depth * 18 + quote * 14) * density).toInt()
    if (marker != null) text.append("$marker ")
    for (run in runs) {
      val from = text.length
      text.append(run.t)
      val to = text.length
      if (to == from) continue
      val isBold = bold || run.bold
      val style = when {
        isBold && run.italic -> Typeface.BOLD_ITALIC
        isBold -> Typeface.BOLD
        run.italic -> Typeface.ITALIC
        else -> Typeface.NORMAL
      }
      if (style != Typeface.NORMAL) text.setSpan(StyleSpan(style), from, to, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      if (run.code) {
        text.setSpan(TypefaceSpan("monospace"), from, to, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        text.setSpan(BackgroundColorSpan(Color.argb(40, 128, 128, 128)), from, to, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
      val href = run.href
      if (href != null) {
        text.setSpan(ForegroundColorSpan(linkColor), from, to, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        text.setSpan(UnderlineSpan(), from, to, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        // An empty address is still streaming in: drawn as a link, not yet tappable.
        if (href.isNotEmpty()) {
          text.setSpan(object : ClickableSpan() {
            override fun onClick(widget: View) = onLink(href)
            override fun updateDrawState(paint: TextPaint) {
              paint.color = linkColor
              paint.isUnderlineText = true
            }
          }, from, to, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
      }
    }
    if (text.length == start) text.append("​")
    val end = text.length
    text.setSpan(AbsoluteSizeSpan(sizeSp, true), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    if (quote > 0) text.setSpan(ForegroundColorSpan(Color.argb(180, Color.red(color), Color.green(color), Color.blue(color))), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    if (indent > 0) text.setSpan(LeadingMarginSpan.Standard(indent), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
  }

  companion object {
    /** The message as plain text, for Copy. */
    fun plainText(blocks: List<WireBlock>): String {
      val lines = mutableListOf<String>()
      fun add(block: WireBlock, prefix: String) {
        when (block) {
          is WireBlock.Paragraph -> lines.add(prefix + block.runs.joinToString("") { it.t })
          is WireBlock.Heading -> lines.add(prefix + block.runs.joinToString("") { it.t })
          is WireBlock.ListBlock -> block.items.forEachIndexed { index, item ->
            val marker = if (block.ordered) "${block.start + index}. " else "• "
            item.forEachIndexed { at, inner -> add(inner, prefix + if (at == 0) marker else "   ") }
          }
          is WireBlock.Code -> lines.add(block.code)
          is WireBlock.Quote -> block.blocks.forEach { add(it, "$prefix> ") }
          WireBlock.Rule -> lines.add("---")
          WireBlock.Unknown -> Unit
        }
      }
      blocks.forEach { add(it, "") }
      return lines.joinToString("\n")
    }
  }
}
