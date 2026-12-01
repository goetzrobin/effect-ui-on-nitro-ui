package com.margelo.nitro.system

// Speech to text with android.speech.SpeechRecognizer. Partial results come
// as the person speaks, then one final result or one error ends the session.
// SpeechRecognizer must be used on the main thread, which is the JavaScript
// thread in Nitro UI, so its listener calls JavaScript directly.

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.Promise
import com.margelo.nitro.core.callSync
import com.margelo.nitro.renderer.AndroidHost

class HybridSpeechRecognizer : HybridSpeechRecognizerSpec() {
  private var recognizer: SpeechRecognizer? = null
  private var session = 0

  override val isAvailable: Boolean
    get() = SpeechRecognizer.isRecognitionAvailable(AndroidHost.context)

  override fun requestPermission(): Promise<Permission> {
    val activity = AndroidHost.activity
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
      return Promise.resolved(Permission.GRANTED)
    }
    val promise = Promise<Permission>()
    val key = "nitro-system.microphone.${System.nanoTime()}"
    var launcher: androidx.activity.result.ActivityResultLauncher<String>? = null
    launcher = activity.activityResultRegistry.register(key, ActivityResultContracts.RequestPermission()) { granted ->
      launcher?.unregister()
      promise.resolve(if (granted) Permission.GRANTED else Permission.DENIED)
    }
    launcher.launch(Manifest.permission.RECORD_AUDIO)
    return promise
  }

  override fun start(options: SpeechOptions, onResult: Callback<(result: SpeechResult) -> Unit>, onError: Callback<(message: String) -> Unit>) {
    cancel()
    val current = ++session
    val made = SpeechRecognizer.createSpeechRecognizer(AndroidHost.context)
    recognizer = made
    var ended = false
    fun end() {
      ended = true
      if (recognizer === made) recognizer = null
      made.destroy()
    }
    made.setRecognitionListener(object : RecognitionListener {
      override fun onPartialResults(partialResults: Bundle?) {
        if (ended || current != session) return
        val text = firstResult(partialResults) ?: return
        onResult.callSync(SpeechResult(text, false))
      }

      override fun onResults(results: Bundle?) {
        if (ended || current != session) return
        val text = firstResult(results) ?: ""
        end()
        onResult.callSync(SpeechResult(text, true))
      }

      override fun onError(error: Int) {
        if (ended || current != session) return
        end()
        onError.callSync(describe(error))
      }

      override fun onReadyForSpeech(params: Bundle?) {}
      override fun onBeginningOfSpeech() {}
      override fun onRmsChanged(rmsdB: Float) {}
      override fun onBufferReceived(buffer: ByteArray?) {}
      override fun onEndOfSpeech() {}
      override fun onEvent(eventType: Int, params: Bundle?) {}
    })
    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, options.onDevice)
      options.locale?.let { putExtra(RecognizerIntent.EXTRA_LANGUAGE, it) }
    }
    made.startListening(intent)
  }

  override fun stop() {
    // Stops listening; onResults still comes with what was heard.
    recognizer?.stopListening()
  }

  override fun cancel() {
    session++
    recognizer?.cancel()
    recognizer?.destroy()
    recognizer = null
  }

  override fun dispose() {
    cancel()
    super.dispose()
  }

  private fun firstResult(bundle: Bundle?): String? =
    bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()

  private fun describe(error: Int): String = when (error) {
    SpeechRecognizer.ERROR_NO_MATCH -> "No speech was recognised."
    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "No speech was heard."
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "The app may not use the microphone."
    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Speech recognition needs the network."
    SpeechRecognizer.ERROR_AUDIO -> "The microphone could not be read."
    else -> "Speech recognition failed ($error)."
  }

  companion object : HybridSpeechRecognizerSpec.Companion {
    override fun constructor() = HybridSpeechRecognizer()
  }
}
