package com.margelo.nitro.fluid

// `shape` on Android: a closed outline drawn as the view's background, so the
// view's children stay on top. A new outline turns from what is on screen
// now, point by point, with a SpringAnimation on a 0 to 1 progress value
// (androidx.dynamicanimation, already on Nitro UI's classpath). Best effort:
// written to match ios/FluidShapeLayer.swift, not run.

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import androidx.dynamicanimation.animation.FloatValueHolder
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import kotlin.math.max

internal class FluidShapeDrawable(private val density: Float) : Drawable() {
  private var from = DoubleArray(0)
  private var to = DoubleArray(0)
  private var fromFill = 0L
  private var toFill = 0L
  private var stroke = 0L
  private var lineWidth = 0f
  private var progress = 1f
  private var animation: SpringAnimation? = null
  private val path = Path()
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }

  fun turnTo(shape: FluidShape, spring: FluidSpring) {
    val now = pointsNow()
    val fillNow = colorNow()
    animation?.cancel()
    animation = null
    from = if (now.size == shape.points.size) now else shape.points
    to = shape.points
    fromFill = fillNow
    toFill = shape.fill.toLong() and 0xffffffffL
    stroke = shape.stroke.toLong() and 0xffffffffL
    lineWidth = max(0.0, shape.lineWidth).toFloat()
    if (spring.duration <= 0 || now.size != shape.points.size) {
      progress = 1f
      invalidateSelf()
      return
    }
    progress = 0f
    val ratio = max(spring.dampingRatio, 0.05)
    val frequency = 4.6 / (ratio * max(spring.duration, 1e-3))
    val holder = FloatValueHolder(0f)
    animation = SpringAnimation(holder).apply {
      this.spring = SpringForce(1f)
        .setDampingRatio(spring.dampingRatio.toFloat())
        .setStiffness((frequency * frequency).toFloat().coerceAtLeast(0.01f))
      setMinimumVisibleChange(DynamicAnimation_MIN)
      addUpdateListener { _, value, _ ->
        progress = value
        invalidateSelf()
      }
      start()
    }
  }

  private fun pointsNow(): DoubleArray {
    if (from.size != to.size) return to
    return DoubleArray(to.size) { from[it] + (to[it] - from[it]) * progress }
  }

  private fun colorNow(): Long {
    val t = progress.coerceIn(0f, 1f)
    fun channel(shift: Int): Long {
      val a = (fromFill shr shift) and 0xff
      val b = (toFill shr shift) and 0xff
      return (a + (b - a) * t).toLong().coerceIn(0, 255) shl shift
    }
    return channel(24) or channel(16) or channel(8) or channel(0)
  }

  override fun draw(canvas: Canvas) {
    val points = pointsNow()
    if (points.size < 2) return
    path.reset()
    path.moveTo(points[0].toFloat() * density, points[1].toFloat() * density)
    var index = 2
    while (index + 1 < points.size) {
      path.lineTo(points[index].toFloat() * density, points[index + 1].toFloat() * density)
      index += 2
    }
    path.close()
    val fill = colorNow()
    if (fill != 0L) {
      paint.style = Paint.Style.FILL
      paint.color = argb(fill)
      canvas.drawPath(path, paint)
    }
    if (stroke != 0L && lineWidth > 0f) {
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = lineWidth * density
      paint.color = argb(stroke)
      canvas.drawPath(path, paint)
    }
  }

  override fun setAlpha(alpha: Int) {}

  override fun setColorFilter(colorFilter: ColorFilter?) {}

  @Deprecated("Deprecated in Java")
  override fun getOpacity(): Int = PixelFormat.TRANSLUCENT

  private companion object {
    const val DynamicAnimation_MIN = 0.002f

    /** 0xRRGGBBAA to Android's 0xAARRGGBB. */
    fun argb(rgba: Long): Int = (((rgba and 0xff) shl 24) or ((rgba shr 8) and 0xffffff)).toInt()
  }
}
