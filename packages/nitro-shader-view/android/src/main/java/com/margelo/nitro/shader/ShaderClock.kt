package com.margelo.nitro.shader

// Seconds that stop while paused, and the phase easing that runs on them.
// The same rules as ios/ShaderClock.swift.
internal class ShaderClock {
  var seconds = 0.0
    private set
  var paused = false
    private set
  private var last: Long? = null

  private var from = 0f
  private var to = 0f
  private var start = 0.0
  private var duration = 0.0

  /** Moves the clock to `nowNanos`. Call once per drawn frame. */
  fun tick(nowNanos: Long = System.nanoTime()) {
    val before = last
    if (before != null && !paused) seconds += (nowNanos - before) / 1e9
    last = nowNanos
  }

  fun setPaused(value: Boolean) {
    tick()
    paused = value
  }

  /** The phase now: `from` eased to `to` (smoothstep), held at `to` after. */
  val phase: Float
    get() {
      if (duration <= 0.0) return to
      val t = ((seconds - start) / duration).coerceIn(0.0, 1.0).toFloat()
      return from + (to - from) * (t * t * (3 - 2 * t))
    }

  fun setPhaseTarget(target: Float, length: Double) {
    tick()
    from = phase
    to = target
    start = seconds
    duration = length
  }
}
