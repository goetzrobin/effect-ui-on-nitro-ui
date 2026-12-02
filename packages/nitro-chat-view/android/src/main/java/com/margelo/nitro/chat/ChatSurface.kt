package com.margelo.nitro.chat

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.Editable
import android.text.TextWatcher
import android.text.method.LinkMovementMethod
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView

// The chat screen as one Android view: the transcript in a RecyclerView
// with a ListAdapter keyed by message id, and the composer, which follows
// the keyboard frame by frame through WindowInsetsAnimationCompat.
//
// Best effort, not yet run on a device. See docs/NATIVE_CHAT.md for what is
// simpler here than on iOS: no Liquid Glass, a pulsing "Thinking" rather
// than a shimmer, and a PopupMenu for Copy and Reply.
class ChatSurface(context: Context) : FrameLayout(context) {
  var onEvent: ((ChatViewEvent) -> Unit)? = null

  private val density = resources.displayMetrics.density
  private fun dp(value: Int) = (value * density).toInt()

  private val list = RecyclerView(context)
  private val layoutManager = LinearLayoutManager(context)
  private val adapter = MessageAdapter()
  private val composer = LinearLayout(context)
  private val field = EditText(context)
  private val attachButton = roundButton("+")
  private val micButton = roundButton("Mic")
  private val sendButton = roundButton("↑")
  private val noticeLabel = TextView(context)
  private val latestButton = roundButton("↓")

  private var messages: List<WireMessage> = emptyList()
  private var hasShownMessages = false
  private var pinnedId: String? = null
  private var keyboard = 0
  private var isStreaming = false
  private var isAtBottom = true
  private var settingText = false

  init {
    setBackgroundColor(Color.WHITE)
    list.layoutManager = layoutManager
    list.adapter = adapter
    list.itemAnimator = null
    list.clipToPadding = false
    addView(list, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

    field.hint = "Message"
    field.maxLines = 5
    field.background = null
    field.setPadding(dp(10), dp(8), dp(10), dp(8))
    field.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
      override fun afterTextChanged(s: Editable?) {
        if (!settingText) emit(ChatViewEventKind.CHANGETEXT, text = s?.toString() ?: "")
      }
    })

    composer.orientation = LinearLayout.HORIZONTAL
    composer.gravity = Gravity.BOTTOM
    composer.setPadding(dp(6), dp(6), dp(6), dp(6))
    composer.background = GradientDrawable().apply {
      cornerRadius = dp(22).toFloat()
      setColor(Color.argb(240, 242, 242, 247))
    }
    composer.addView(attachButton)
    composer.addView(field, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    composer.addView(micButton)
    composer.addView(sendButton)
    attachButton.setOnClickListener { emit(ChatViewEventKind.ATTACHPRESSED) }
    micButton.setOnClickListener { emit(ChatViewEventKind.MICPRESSED) }
    sendButton.setOnClickListener {
      if (isStreaming) emit(ChatViewEventKind.STOPPRESSED) else emit(ChatViewEventKind.SEND, text = field.text.toString())
    }
    addView(composer, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply {
      setMargins(dp(10), 0, dp(10), dp(8))
    })

    noticeLabel.textSize = 13f
    noticeLabel.setTextColor(Color.GRAY)
    noticeLabel.gravity = Gravity.CENTER
    noticeLabel.visibility = View.GONE
    addView(noticeLabel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))

    latestButton.alpha = 0f
    latestButton.isClickable = false
    latestButton.setOnClickListener { scrollToLatest(true) }
    addView(latestButton, LayoutParams(dp(36), dp(36), Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL))

    // The composer rides on the keyboard frame by frame; the list's bottom padding follows at the end.
    ViewCompat.setWindowInsetsAnimationCallback(this, object : WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_STOP) {
      override fun onProgress(insets: WindowInsetsCompat, running: List<WindowInsetsAnimationCompat>): WindowInsetsCompat {
        moveWithKeyboard(insets)
        return insets
      }
    })
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      moveWithKeyboard(insets)
      insets
    }
    list.addOnScrollListener(object : RecyclerView.OnScrollListener() {
      override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) = updateAtBottom()
    })
    list.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> updatePadding() }
    composer.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> updatePadding() }
  }

  private fun roundButton(label: String) = TextView(context).apply {
    text = label
    gravity = Gravity.CENTER
    textSize = 15f
    typeface = Typeface.DEFAULT_BOLD
    minWidth = dp(36)
    minHeight = dp(36)
    setTextColor(Color.BLACK)
  }

  // From JavaScript

  fun setPlaceholder(text: String) { field.hint = text }
  fun setShowsMic(shows: Boolean) { micButton.visibility = if (shows) View.VISIBLE else View.GONE }
  fun setShowsAttach(shows: Boolean) { attachButton.visibility = if (shows) View.VISIBLE else View.GONE }

  fun setStreaming(streaming: Boolean) {
    isStreaming = streaming
    sendButton.text = if (streaming) "■" else "↑"
  }

  fun setNotice(text: String) {
    noticeLabel.text = text
    noticeLabel.visibility = if (text.isEmpty()) View.GONE else View.VISIBLE
    updatePadding()
  }

  fun setComposerText(text: String) {
    if (field.text.toString() == text) return
    settingText = true
    field.setText(text)
    field.setSelection(text.length)
    settingText = false
  }

  fun setMessages(next: List<WireMessage>) {
    val unique = next.distinctBy { it.id }
    val before = messages.map { it.id }.toSet()
    val isFirst = !hasShownMessages && unique.isNotEmpty()
    val newUser = if (hasShownMessages) unique.lastOrNull { it.isUser && it.id !in before } else null
    messages = unique
    if (pinnedId != null && unique.none { it.id == pinnedId }) pinnedId = null
    adapter.submitList(unique) {
      if (isFirst) list.post { scrollToLatest(false) }
      if (newUser != null) pin(newUser.id)
    }
    if (unique.isNotEmpty()) hasShownMessages = true
  }

  fun setMessage(id: String, message: WireMessage) {
    if (message.id != id) return
    val index = messages.indexOfFirst { it.id == id }
    if (index < 0 || messages[index] == message) return
    messages = messages.toMutableList().also { it[index] = message }
    // Only this row is bound again; DiffUtil finds it by id.
    adapter.submitList(messages) { updatePadding() }
  }

  fun appendToMessage(id: String, tail: WireTail) {
    val current = messages.firstOrNull { it.id == id } ?: return
    setMessage(id, ChatWire.apply(tail, current))
  }

  fun scrollToLatest(animated: Boolean) {
    val last = adapter.itemCount - 1
    if (last < 0) return
    if (animated) list.smoothScrollToPosition(last) else layoutManager.scrollToPositionWithOffset(last, -100_000)
  }

  // Scrolling

  /** The new user message goes to the top; the list's bottom padding leaves room for the reply. */
  private fun pin(id: String) {
    pinnedId = id
    val index = messages.indexOfFirst { it.id == id }
    if (index < 0) return
    updatePadding()
    layoutManager.scrollToPositionWithOffset(index, 0)
  }

  private fun obstruction(): Int = composer.height + dp(16) + keyboard + (if (noticeLabel.visibility == View.VISIBLE) noticeLabel.height else 0)

  /** Room under a pinned message: the viewport less what is below the message's top. */
  private fun replyRoom(obstruction: Int): Int {
    val id = pinnedId ?: return 0
    val index = messages.indexOfFirst { it.id == id }
    val pinned = layoutManager.findViewByPosition(index) ?: return 0
    val last = layoutManager.findViewByPosition(messages.size - 1) ?: return 0
    val below = last.bottom - pinned.top
    return maxOf(0, list.height - obstruction - below)
  }

  private fun updatePadding() {
    val obstruction = obstruction()
    val padding = obstruction + replyRoom(obstruction)
    if (list.paddingBottom != padding) list.setPadding(0, dp(8), 0, padding)
    noticeLabel.translationY = -(composer.height + dp(14) + keyboard).toFloat()
    latestButton.translationY = noticeLabel.translationY - (if (noticeLabel.visibility == View.VISIBLE) noticeLabel.height else 0) - dp(10)
    updateAtBottom()
  }

  private fun moveWithKeyboard(insets: WindowInsetsCompat) {
    val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
    val bars = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
    val next = maxOf(ime, bars)
    if (next == keyboard) return
    val delta = next - keyboard
    val wasAtBottom = !list.canScrollVertically(1)
    keyboard = next
    composer.translationY = -next.toFloat()
    updatePadding()
    // Keep the newest content in view as the keyboard rises, unless a finger is on the list.
    if (delta > 0 && wasAtBottom && list.scrollState == RecyclerView.SCROLL_STATE_IDLE) list.scrollBy(0, delta)
  }

  private fun updateAtBottom() {
    if (!hasShownMessages) return
    val atBottom = !list.canScrollVertically(1)
    latestButton.isClickable = !atBottom
    latestButton.animate().alpha(if (atBottom) 0f else 1f).setDuration(200).start()
    if (atBottom == isAtBottom) return
    isAtBottom = atBottom
    post { if (isAtBottom == atBottom) emit(ChatViewEventKind.SCROLLEDAWAY, isAtBottom = atBottom) }
  }

  private fun emit(kind: ChatViewEventKind, text: String = "", id: String = "", action: String = "", url: String = "", isAtBottom: Boolean = false) {
    onEvent?.invoke(ChatViewEvent(kind, text, id, action, url, isAtBottom))
  }

  // Rows

  private inner class MessageAdapter : ListAdapter<WireMessage, MessageHolder>(object : DiffUtil.ItemCallback<WireMessage>() {
    override fun areItemsTheSame(a: WireMessage, b: WireMessage) = a.id == b.id
    override fun areContentsTheSame(a: WireMessage, b: WireMessage) = a == b
  }) {
    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) = MessageHolder(LinearLayout(parent.context))
    override fun onBindViewHolder(holder: MessageHolder, position: Int) = holder.bind(getItem(position))
  }

  private inner class MessageHolder(private val row: LinearLayout) : RecyclerView.ViewHolder(row) {
    private val bubble = LinearLayout(row.context)
    private val note = TextView(row.context)
    private var pulse: ValueAnimator? = null

    init {
      row.orientation = LinearLayout.VERTICAL
      row.layoutParams = RecyclerView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      row.setPadding(dp(16), dp(6), dp(16), dp(6))
      bubble.orientation = LinearLayout.VERTICAL
      row.addView(bubble)
      note.textSize = 12f
      note.setTextColor(Color.GRAY)
      row.addView(note)
    }

    fun bind(message: WireMessage) {
      pulse?.cancel()
      pulse = null
      bubble.removeAllViews()
      val user = message.isUser
      bubble.layoutParams = (bubble.layoutParams as LinearLayout.LayoutParams).apply {
        width = if (user) ViewGroup.LayoutParams.WRAP_CONTENT else ViewGroup.LayoutParams.MATCH_PARENT
        gravity = if (user) Gravity.END else Gravity.START
        leftMargin = if (user) dp(48) else 0
      }
      bubble.background = if (user) GradientDrawable().apply { cornerRadius = dp(18).toFloat(); setColor(Color.BLACK) } else null
      bubble.setPadding(if (user) dp(14) else 0, if (user) dp(10) else 0, if (user) dp(14) else 0, if (user) dp(10) else 0)
      val color = if (user) Color.WHITE else Color.BLACK
      if (message.isWaiting) {
        val thinking = TextView(row.context).apply {
          text = "Thinking"
          textSize = 16f
          setTextColor(Color.GRAY)
        }
        bubble.addView(thinking)
        pulse = ObjectAnimator.ofFloat(thinking, View.ALPHA, 1f, 0.35f).apply {
          duration = 700
          repeatMode = ValueAnimator.REVERSE
          repeatCount = ValueAnimator.INFINITE
          start()
        }
      } else {
        val markdown = ChatMarkdown(color, Color.rgb(0, 122, 255), density) { url -> emit(ChatViewEventKind.LINKPRESSED, url = url) }
        for (piece in markdown.pieces(message.blocks)) bubble.addView(viewFor(piece, color))
      }
      note.text = message.note
      note.visibility = if (message.note.isEmpty()) View.GONE else View.VISIBLE
      note.gravity = if (user) Gravity.END else Gravity.START
      bubble.setOnLongClickListener { showMenu(message) ; true }
    }

    private fun viewFor(piece: ChatPiece, color: Int): View = when (piece) {
      is ChatPiece.Text -> TextView(row.context).apply {
        text = piece.text
        setTextColor(color)
        textSize = 16f
        setLineSpacing(dp(3).toFloat(), 1f)
        movementMethod = LinkMovementMethod.getInstance()
        setOnLongClickListener { (parent as? View)?.performLongClick() ?: false }
      }
      is ChatPiece.Code -> HorizontalScrollView(row.context).apply {
        background = GradientDrawable().apply { cornerRadius = dp(10).toFloat(); setColor(Color.rgb(242, 242, 247)) }
        setPadding(dp(12), dp(10), dp(12), dp(10))
        addView(TextView(row.context).apply {
          text = piece.code.ifEmpty { " " }
          typeface = Typeface.MONOSPACE
          textSize = 14f
          setTextColor(Color.BLACK)
          setHorizontallyScrolling(true)
        })
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6); bottomMargin = dp(6) }
      }
      ChatPiece.Rule -> View(row.context).apply {
        setBackgroundColor(Color.LTGRAY)
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1).apply { topMargin = dp(8); bottomMargin = dp(8) }
      }
    }

    private fun showMenu(message: WireMessage) {
      val menu = PopupMenu(row.context, bubble)
      menu.menu.add(0, 1, 0, "Copy")
      menu.menu.add(0, 2, 1, "Reply")
      menu.setOnMenuItemClickListener { item ->
        if (item.itemId == 1) {
          val clipboard = row.context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
          clipboard.setPrimaryClip(ClipData.newPlainText("message", ChatMarkdown.plainText(message.blocks)))
          emit(ChatViewEventKind.CONTEXTACTION, id = message.id, action = "copy")
        } else {
          emit(ChatViewEventKind.CONTEXTACTION, id = message.id, action = "reply")
        }
        true
      }
      menu.show()
    }
  }
}
