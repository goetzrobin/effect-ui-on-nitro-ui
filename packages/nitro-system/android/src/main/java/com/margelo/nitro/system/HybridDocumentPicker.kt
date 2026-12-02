package com.margelo.nitro.system

// The system file picker (ACTION_OPEN_DOCUMENT). The picked file is copied
// into the app's cache folder, so its file:// URL stays readable.

import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.margelo.nitro.core.ArrayBuffer
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import java.io.File
import java.util.UUID

class HybridDocumentPicker : HybridDocumentPickerSpec() {
  private var isOpen = false

  override fun pick(kinds: Array<DocumentKind>): Promise<Array<PickedDocument>> {
    if (isOpen) return Promise.rejected(IllegalStateException("A document picker is already open."))
    isOpen = true
    val activity = AndroidHost.activity
    val promise = Promise<Array<PickedDocument>>()
    val key = "nitro-system.documents.${System.nanoTime()}"
    var launcher: ActivityResultLauncher<Array<String>>? = null
    launcher = activity.activityResultRegistry.register(key, ActivityResultContracts.OpenDocument()) { uri: Uri? ->
      launcher?.unregister()
      isOpen = false
      if (uri == null) {
        promise.resolve(emptyArray())
        return@register
      }
      Thread {
        try {
          promise.resolve(arrayOf(copy(uri)))
        } catch (error: Throwable) {
          promise.reject(error)
        }
      }.start()
    }
    launcher.launch(mimeTypes(kinds))
    return promise
  }

  override fun readBase64(uri: String): Promise<String> = Promise.parallel {
    Base64.encodeToString(fileOf(uri).readBytes(), Base64.NO_WRAP)
  }

  override fun readBytes(uri: String): Promise<ArrayBuffer> = Promise.parallel {
    ArrayBuffer.copy(fileOf(uri).readBytes())
  }

  private fun mimeTypes(kinds: Array<DocumentKind>): Array<String> {
    val all = if (kinds.isEmpty()) DocumentKind.values() else kinds
    return all.map {
      when (it) {
        DocumentKind.PDF -> "application/pdf"
        DocumentKind.IMAGE -> "image/*"
        DocumentKind.TEXT -> "text/*"
      }
    }.toTypedArray()
  }

  private fun copy(uri: Uri): PickedDocument {
    val resolver = AndroidHost.context.contentResolver
    var name = "document"
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) name = cursor.getString(0) ?: name
    }
    val folder = File(AndroidHost.context.cacheDir, "picked/${UUID.randomUUID()}").apply { mkdirs() }
    val file = File(folder, name)
    resolver.openInputStream(uri).use { input ->
      checkNotNull(input) { "The picked file could not be opened." }
      file.outputStream().use { output -> input.copyTo(output) }
    }
    val type = resolver.getType(uri) ?: "application/octet-stream"
    return PickedDocument(name, file.length().toDouble(), type, Uri.fromFile(file).toString())
  }

  private fun fileOf(uri: String): File {
    val parsed = Uri.parse(uri)
    require(parsed.scheme == "file") { "Not a file URL: $uri" }
    return File(checkNotNull(parsed.path))
  }

  companion object : HybridDocumentPickerSpec.Companion {
    override fun constructor() = HybridDocumentPicker()
  }
}
