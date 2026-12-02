package com.margelo.nitro.shader

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RuntimeShader
import android.os.Build
import android.view.Choreographer
import androidx.annotation.RequiresApi
import com.margelo.nitro.renderer.NitroViewGroup

// The Android view behind a shader view. It asks Choreographer for a frame
// while it is on screen and not paused, and draws the shader under its
// children. AGSL needs Android 13 (API 33); below that it draws a plain
// circle for `breath` (same size rule) and a flat colour for the others.
internal class ShaderSurface(context: Context) : NitroViewGroup(context), Choreographer.FrameCallback {
  var shader: ShaderName = ShaderName.NOISE
    set(value) {
      field = value
      runtime = null
      invalidate()
    }
  var color = floatArrayOf(0.07f, 0.07f, 0.07f, 1f)
    set(value) {
      // Once the view has drawn, a new colour eases in from what is on screen.
      colorFrom = if (hasDrawn) colorShown(field) else value
      colorSince = clock.seconds
      field = value
      invalidate()
    }
  var backdrop = floatArrayOf(1f, 1f, 1f, 1f)
    set(value) { field = value; invalidate() }
  var intensity = 1f
    set(value) { field = value; invalidate() }
  var count = 300f
    set(value) { field = value; invalidate() }
  var dotSize = 0.012f
    set(value) { field = value; invalidate() }
  var idle = false
    set(value) { field = value; invalidate() }

  private var colorFrom = floatArrayOf(0.07f, 0.07f, 0.07f, 1f)
  private var colorSince = -100.0
  private var hasDrawn = false
  private val visible = android.graphics.Rect()

  private val clock = ShaderClock()
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private var runtime: Any? = null
  private var ticking = false

  init {
    setWillNotDraw(false)
  }

  fun setPaused(paused: Boolean) {
    clock.setPaused(paused)
    updateTicking()
    invalidate()
  }

  fun setPhaseTarget(target: Float, seconds: Double) {
    clock.setPhaseTarget(target, seconds)
    invalidate()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    updateTicking()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    updateTicking()
  }

  private fun updateTicking() {
    val want = isAttachedToWindow && !clock.paused
    if (want == ticking) return
    ticking = want
    val choreographer = Choreographer.getInstance()
    if (want) choreographer.postFrameCallback(this) else choreographer.removeFrameCallback(this)
  }

  override fun doFrame(frameTimeNanos: Long) {
    if (!ticking) return
    // Out of sight (a card scrolled away): ask for the next frame but draw nothing.
    if (isShown && getGlobalVisibleRect(visible)) invalidate() else clock.tick()
    Choreographer.getInstance().postFrameCallback(this)
  }

  /** The colour on screen now: eased from the last one towards `target`. */
  private fun colorShown(target: FloatArray = color): FloatArray {
    val t = ((clock.seconds - colorSince) / COLOR_SECONDS).coerceIn(0.0, 1.0).toFloat()
    val k = t * t * (3 - 2 * t)
    return FloatArray(4) { colorFrom[it] + (target[it] - colorFrom[it]) * k }
  }

  override fun onDraw(canvas: Canvas) {
    clock.tick()
    if (Build.VERSION.SDK_INT >= 33) drawShader(canvas) else drawPlain(canvas)
    super.onDraw(canvas)
  }

  @RequiresApi(33)
  private fun drawShader(canvas: Canvas) {
    val made = (runtime as? RuntimeShader) ?: RuntimeShader(ShaderSources.of(shader)).also { runtime = it }
    made.setFloatUniform("size", width.toFloat(), height.toFloat())
    made.setFloatUniform("time", (clock.seconds % 3600.0).toFloat())
    made.setFloatUniform("phase", clock.phase)
    made.setFloatUniform("intensity", intensity)
    val shown = colorShown()
    made.setFloatUniform("color", shown[0], shown[1], shown[2], shown[3])
    made.setFloatUniform("backdrop", backdrop[0], backdrop[1], backdrop[2], backdrop[3])
    made.setFloatUniform("count", count)
    made.setFloatUniform("dotSize", dotSize)
    made.setFloatUniform("idle", if (idle) 1f else 0f)
    hasDrawn = true
    paint.shader = made
    canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
  }

  private fun drawPlain(canvas: Canvas) {
    paint.shader = null
    paint.color = argb(backdrop)
    canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
    paint.color = argb(color)
    if (shader == ShaderName.BREATH) {
      val side = minOf(width, height).toFloat()
      val p = clock.phase.coerceIn(0f, 1f)
      canvas.drawCircle(width / 2f, height / 2f, side * (0.2f + 0.24f * p), paint)
    } else {
      paint.alpha = (255 * 0.4f * intensity).toInt().coerceIn(0, 255)
      canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
    }
  }

  companion object {
    const val COLOR_SECONDS = 0.8

    val isGpu: Boolean get() = Build.VERSION.SDK_INT >= 33

    fun argb(rgba: FloatArray): Int =
      Color.argb((rgba[3] * 255).toInt(), (rgba[0] * 255).toInt(), (rgba[1] * 255).toInt(), (rgba[2] * 255).toInt())
  }
}
