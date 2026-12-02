package com.margelo.nitro.shader

import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

// The Nitro view: parameters from JavaScript go straight to the surface,
// which draws on Choreographer's clock. Nothing here runs per frame.
class HybridShaderView
private constructor(
  override val nativeState: ViewState,
  private val surface: ShaderSurface,
) : HybridShaderViewSpec(), NativeView, ViewOperations by nativeState {
  override var shader: ShaderName = ShaderName.NOISE
    set(value) { field = value; surface.shader = value }
  override var color: Double = 0x111111ff.toDouble()
    set(value) { field = value; surface.color = rgba(value) }
  override var backdrop: Double = 0xffffffffL.toDouble()
    set(value) { field = value; surface.backdrop = rgba(value) }
  override var intensity: Double = 1.0
    set(value) { field = value; surface.intensity = value.coerceIn(0.0, 1.0).toFloat() }
  override var paused: Boolean = false
    set(value) { field = value; surface.setPaused(value) }
  override var count: Double = 300.0
    set(value) { field = value; surface.count = value.coerceIn(1.0, 2000.0).toFloat() }
  override var dotSize: Double = 0.012
    set(value) { field = value; surface.dotSize = value.coerceIn(0.0, 0.2).toFloat() }
  override var idle: Boolean = false
    set(value) { field = value; surface.idle = value }

  override fun setPhaseTarget(target: Double, seconds: Double) {
    surface.setPhaseTarget(target.toFloat(), maxOf(0.0, seconds))
  }

  init {
    nativeState.bind(this)
  }

  companion object : HybridShaderViewSpec.Companion {
    override val isGpu: Boolean get() = ShaderSurface.isGpu

    override fun constructor(): HybridShaderView {
      val surface = ShaderSurface(AndroidHost.context)
      return HybridShaderView(ViewState(surface), surface)
    }

    /** 0xRRGGBBAA as four floats from 0 to 1. */
    internal fun rgba(value: Double): FloatArray {
      val bits = value.toLong() and 0xffffffffL
      return floatArrayOf(
        ((bits shr 24) and 0xff) / 255f,
        ((bits shr 16) and 0xff) / 255f,
        ((bits shr 8) and 0xff) / 255f,
        (bits and 0xff) / 255f,
      )
    }
  }
}
