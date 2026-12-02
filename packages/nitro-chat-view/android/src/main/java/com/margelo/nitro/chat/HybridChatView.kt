package com.margelo.nitro.chat

import com.margelo.nitro.core.Callback
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

// The Nitro view: calls from JavaScript go to the surface; events from the
// surface go back through the one listener. Nothing here runs per frame.
class HybridChatView
private constructor(
  override val nativeState: ViewState,
  private val surface: ChatSurface,
) : HybridChatViewSpec(), NativeView, ViewOperations by nativeState {
  override var placeholder: String = "Message"
    set(value) { field = value; surface.setPlaceholder(value) }
  override var showsMic: Boolean = true
    set(value) { field = value; surface.setShowsMic(value) }
  override var showsAttach: Boolean = true
    set(value) { field = value; surface.setShowsAttach(value) }
  override var isStreaming: Boolean = false
    set(value) { field = value; surface.setStreaming(value) }
  override var notice: String = ""
    set(value) { field = value; surface.setNotice(value) }

  override fun setMessages(json: String) {
    ChatWire.messages(json)?.let { surface.setMessages(it) }
  }

  override fun setMessage(id: String, json: String) {
    ChatWire.message(json)?.let { surface.setMessage(id, it) }
  }

  override fun appendToMessage(id: String, json: String) {
    ChatWire.tail(json)?.let { surface.appendToMessage(id, it) }
  }

  override fun setComposerText(text: String) = surface.setComposerText(text)

  override fun setComposerAttachments(json: String) {
    ChatWire.attachments(json)?.let { surface.setComposerAttachments(it) }
  }

  override fun scrollToLatest(animated: Boolean) = surface.scrollToLatest(animated)

  override fun setOnEvent(listener: Callback<(event: ChatViewEvent) -> Unit>) {
    surface.onEvent = { event -> listener.callSync(event) }
  }

  init {
    nativeState.bind(this)
  }

  companion object : HybridChatViewSpec.Companion {
    override fun constructor(): HybridChatView {
      val surface = ChatSurface(AndroidHost.context)
      return HybridChatView(ViewState(surface), surface)
    }
  }
}
