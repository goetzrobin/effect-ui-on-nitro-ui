internal import QuartzCore

/// Seconds that stop while paused, and the phase easing that runs on them.
/// The same rules are in `android/.../ShaderClock.kt`.
struct ShaderClock {
  private(set) var seconds: Double = 0
  private var last: CFTimeInterval?
  private(set) var paused = false

  private var from: Float = 0
  private var to: Float = 0
  private var start: Double = 0
  private var duration: Double = 0

  /// Moves the clock to now. Call once per drawn frame.
  mutating func tick(now: CFTimeInterval = CACurrentMediaTime()) {
    if let last, !paused { seconds += now - last }
    last = now
  }

  mutating func setPaused(_ value: Bool, now: CFTimeInterval = CACurrentMediaTime()) {
    tick(now: now)
    paused = value
  }

  /// The phase now: `from` eased to `to` (smoothstep), held at `to` after.
  var phase: Float {
    guard duration > 0 else { return to }
    let t = Float(max(0, min(1, (seconds - start) / duration)))
    return from + (to - from) * (t * t * (3 - 2 * t))
  }

  mutating func setPhaseTarget(_ target: Float, seconds length: Double) {
    tick()
    from = phase
    to = target
    start = seconds
    duration = length
  }
}
