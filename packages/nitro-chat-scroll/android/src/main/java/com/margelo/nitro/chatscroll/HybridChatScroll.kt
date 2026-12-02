package com.margelo.nitro.chatscroll

// The Android side of ChatScroll is a stub for now, and has never been
// compiled. It takes the calls and does nothing, and says so with
// `handlesKeyboard = false`: the Chat screen then pads itself from the
// keyboard inset, as it did before this module, and the list keeps Nitro
// UI's own scrolling. No scroll reports come, so the screen never shows
// the jump button on Android.
//
// The iOS version (ios/HybridChatScroll.swift) is the one to port: Nitro
// UI's Android list is a RecyclerView inside the `NativeView`, so
// `addOnScrollListener` would give the reports, a bottom padding with
// `clipToPadding = false` the reply space, and WindowInsetsAnimationCompat
// the keyboard frame by frame.

import com.margelo.nitro.core.Callback
import com.margelo.nitro.renderer.HybridViewSpec

class HybridChatScroll : HybridChatScrollSpec() {
  override val handlesKeyboard: Boolean = false

  override val state: ChatScrollState
    get() = ChatScrollState(0.0, 0.0, 0.0, 0.0, 0.0, true, false)

  override fun attach(
    list: HybridViewSpec,
    dock: HybridViewSpec,
    options: ChatScrollOptions,
    onChange: Callback<(state: ChatScrollState) -> Unit>,
  ) {}

  override fun lift(view: HybridViewSpec) {}

  override fun detach() {}

  override fun pin(itemId: String, index: Double) {}

  override fun scrollToBottom(animated: Boolean) {}

  companion object : HybridChatScrollSpec.Companion {
    override fun constructor() = HybridChatScroll()
  }
}
