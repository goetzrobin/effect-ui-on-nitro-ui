package com.margelo.nitro.fluid

// Springs that start at the finger's velocity and can be stopped mid-flight,
// and 3D turns with perspective, on Nitro UI's views.
//
// JavaScript passes a Nitro UI `View`. Every Nitro UI view on Android is a
// `NativeView`, whose `nativeState.view` is the Android View (as in
// nitro-ui-glass). Each part of the transform is its own SpringAnimation from
// androidx.dynamicanimation, which Nitro UI's runtime already depends on.
// Android animates the view's real properties, so where a view is mid-spring
// is read straight from it.
//
// All calls come on the main thread, which is the JavaScript thread.

import android.view.View
import androidx.dynamicanimation.animation.DynamicAnimation
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.ErrorSource
import com.margelo.nitro.core.GlobalErrorHandler
import com.margelo.nitro.core.callSync
import com.margelo.nitro.renderer.HybridViewSpec
import com.margelo.nitro.renderer.NativeView
import java.util.WeakHashMap
import kotlin.math.abs
import kotlin.math.max

class HybridFluid : HybridFluidSpec() {
  override var perspective: Double = 800.0

  private class Run(
    val animations: List<SpringAnimation>,
    val onEnd: Callback<(finished: Boolean) -> Unit>,
  ) {
    var left = animations.size
  }

  // Weak keys: a view that goes away takes its spring with it.
  private val runs = WeakHashMap<View, Run>()

  override fun set(view: HybridViewSpec, transform: FluidTransform) {
    val target = androidView(view)
    finish(target, finished = false)
    apply(target, transform)
  }

  override fun spring(
    view: HybridViewSpec,
    to: FluidTransform,
    spring: FluidSpring,
    velocity: FluidTransform,
    onEnd: Callback<(finished: Boolean) -> Unit>,
  ) {
    val target = androidView(view)
    finish(target, finished = false)
    setPerspective(target)
    val density = target.resources.displayMetrics.density.toDouble()
    // The same spring as Nitro UI's HybridAnimator and src/motion.ts: it settles in about `duration`.
    val ratio = max(spring.dampingRatio, 0.05)
    val frequency = 4.6 / (ratio * max(spring.duration, 1e-3))
    val dampingRatio = spring.dampingRatio.toFloat()
    val stiffness = (frequency * frequency).toFloat().coerceAtLeast(0.01f)
    val parts = listOf(
      Part(DynamicAnimation.TRANSLATION_X, to.x * density, velocity.x * density, target.translationX),
      Part(DynamicAnimation.TRANSLATION_Y, to.y * density, velocity.y * density, target.translationY),
      Part(DynamicAnimation.SCALE_X, to.scale, velocity.scale, target.scaleX),
      Part(DynamicAnimation.SCALE_Y, to.scale, velocity.scale, target.scaleY),
      Part(DynamicAnimation.ROTATION_Y, to.rotationY, velocity.rotationY, target.rotationY),
      Part(DynamicAnimation.ROTATION, to.rotationZ, velocity.rotationZ, target.rotation),
    )
    val animations = parts
      .filter { abs(it.now - it.to) > 1e-6 || it.velocity != 0.0 }
      .map { part ->
        SpringAnimation(target, part.property).apply {
          this.spring = SpringForce(part.to.toFloat())
            .setDampingRatio(dampingRatio)
            .setStiffness(stiffness)
          setStartVelocity(part.velocity.toFloat())
          if (part.property !== DynamicAnimation.TRANSLATION_X && part.property !== DynamicAnimation.TRANSLATION_Y) {
            setMinimumVisibleChange(DynamicAnimation.MIN_VISIBLE_CHANGE_SCALE)
          }
        }
      }
    val run = Run(animations, onEnd)
    runs[target] = run
    if (animations.isEmpty()) {
      // Already there. End on the next turn, as Core Animation does on iOS, not inside this call.
      target.post { if (runs[target] === run) finish(target, finished = true) }
      return
    }
    for (animation in animations) {
      animation.addEndListener { _, _, _, _ ->
        if (runs[target] !== run) return@addEndListener
        run.left -= 1
        if (run.left == 0) finish(target, finished = true)
      }
    }
    for (animation in animations) animation.start()
  }

  override fun stop(view: HybridViewSpec): FluidTransform? {
    val target = androidView(view)
    if (runs[target] == null) return null
    // Android animates the real properties: what the view holds now is what is on screen.
    val now = read(target)
    finish(target, finished = false)
    return now
  }

  override fun current(view: HybridViewSpec): FluidTransform = read(androidView(view))

  // Outlines drawn under a view's content: a FluidShapeDrawable as the view's background.
  private val outlines = WeakHashMap<View, FluidShapeDrawable>()

  override fun shape(view: HybridViewSpec, shape: FluidShape, spring: FluidSpring) {
    val target = androidView(view)
    val density = target.resources.displayMetrics.density
    val drawable = outlines.getOrPut(target) {
      FluidShapeDrawable(density).also { target.background = it }
    }
    drawable.turnTo(shape, spring)
  }

  private class Part(
    val property: DynamicAnimation.ViewProperty,
    val to: Double,
    val velocity: Double,
    nowValue: Float,
  ) {
    val now = nowValue.toDouble()
  }

  private fun androidView(view: HybridViewSpec): View =
    (view as? NativeView)?.nativeState?.view ?: throw IllegalArgumentException("Fluid needs a Nitro UI view.")

  /** Ends the running spring, if any: cancels what is left of it and calls its onEnd once. */
  private fun finish(view: View, finished: Boolean) {
    val run = runs.remove(view) ?: return
    if (!finished) for (animation in run.animations) animation.cancel()
    try {
      run.onEnd.callSync(finished)
    } catch (error: Throwable) {
      GlobalErrorHandler.reportError(ErrorSource.JS_CALLBACK, error)
    }
  }

  private fun apply(view: View, transform: FluidTransform) {
    val density = view.resources.displayMetrics.density
    setPerspective(view)
    view.translationX = (transform.x * density).toFloat()
    view.translationY = (transform.y * density).toFloat()
    view.scaleX = transform.scale.toFloat()
    view.scaleY = transform.scale.toFloat()
    view.rotationY = transform.rotationY.toFloat()
    view.rotation = transform.rotationZ.toFloat()
  }

  private fun read(view: View): FluidTransform {
    val density = view.resources.displayMetrics.density.toDouble()
    return FluidTransform(
      view.translationX / density,
      view.translationY / density,
      view.scaleX.toDouble(),
      view.rotationY.toDouble(),
      view.rotation.toDouble(),
    )
  }

  /**
   * iOS puts the eye `perspective` points from the screen. Android's camera
   * distance is in its own units (1/72 inch per density-independent dot), so
   * the same eye is `perspective * density * densityDpi / 72`.
   */
  private fun setPerspective(view: View) {
    val metrics = view.resources.displayMetrics
    view.cameraDistance = (perspective * metrics.density * metrics.densityDpi / 72.0).toFloat()
  }

  companion object : HybridFluidSpec.Companion {
    override fun constructor() = HybridFluid()
  }
}
