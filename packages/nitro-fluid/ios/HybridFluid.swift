//
//  HybridFluid.swift
//  NitroFluid
//
//  Springs that start at the finger's velocity and can be stopped mid-flight,
//  and 3D turns with perspective, on Nitro UI's views.
//
//  JavaScript passes a Nitro UI `View`. Its `view` is the UIView, as in
//  Nitro UI's own `View.getAllowedChildView`.
//
//  Each part of the transform is its own CASpringAnimation on a `transform.*`
//  key path, the key paths Nitro UI's View.swift uses for scale and rotation.
//  One animation per part means each part keeps its own start velocity, and a
//  turn from 0 to 180 degrees turns, where a whole-matrix animation would
//  take the shortest way or none at all. The springs run in Core Animation,
//  so they keep moving while JavaScript is busy.
//
//  Where a view is mid-spring is worked out from the spring's equation
//  (FluidSpringCurve), the same one the TypeScript fake plays, not read back
//  from the layer. So a turn of 200 degrees stays 200, not -160.
//
//  All calls come on the main thread, which is the JavaScript thread.
//

internal import NitroModules
internal import NitroUIRenderer
import QuartzCore
internal import UIKit

final class HybridFluid: HybridFluidSpec {
  var perspective: Double = 800

  private final class Run {
    let from: FluidTransform
    let to: FluidTransform
    let curve: FluidSpringCurve
    /** Per part: target distances per second. */
    let relative: [Double]
    let start: CFTimeInterval
    let onEnd: any Callback<(Bool), Void>

    init(from: FluidTransform, to: FluidTransform, curve: FluidSpringCurve, relative: [Double], onEnd: any Callback<(Bool), Void>) {
      self.from = from
      self.to = to
      self.curve = curve
      self.relative = relative
      self.start = CACurrentMediaTime()
      self.onEnd = onEnd
    }

    func at(_ time: CFTimeInterval) -> FluidTransform {
      let elapsed = time - start
      let a = from.parts, b = to.parts
      return FluidTransform(parts: (0..<5).map { a[$0] + (b[$0] - a[$0]) * curve.progress(elapsed, velocity: relative[$0]) })
    }
  }

  private final class State {
    var model: FluidTransform
    var run: Run?
    init(model: FluidTransform) { self.model = model }
  }

  /** Weak keys: a view that goes away takes its state with it. */
  private let states = NSMapTable<UIView, State>.weakToStrongObjects()

  func set(view: any HybridViewSpec, transform: FluidTransform) throws {
    let target = view.view
    let state = stateOf(target)
    finish(state, target, finished: false)
    state.model = transform
    apply(transform, to: target.layer)
  }

  func spring(view: any HybridViewSpec, to: FluidTransform, spring: FluidSpring,
              velocity: FluidTransform, onEnd: any Callback<(Bool), Void>) throws {
    let target = view.view
    let state = stateOf(target)
    let from = current(state, target)
    finish(state, target, finished: false)
    let curve = FluidSpringCurve(duration: spring.duration, dampingRatio: spring.dampingRatio)
    let a = from.parts, b = to.parts, v = velocity.parts
    // Each part's velocity as a share of its own distance per second, as CASpringAnimation takes it.
    let relative = (0..<5).map { abs(b[$0] - a[$0]) < 1e-9 ? 0 : v[$0] / (b[$0] - a[$0]) }
    let run = Run(from: from, to: to, curve: curve, relative: relative, onEnd: onEnd)
    state.run = run
    state.model = to

    let layer = target.layer
    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak state, weak target] in
      guard let self, let state, let target, state.run === run else { return }
      self.finish(state, target, finished: true)
    }
    apply(to, to: layer)
    for (index, part) in FluidPart.all.enumerated() where abs(b[index] - a[index]) >= 1e-9 {
      let animation = CASpringAnimation(keyPath: part.keyPath)
      animation.mass = 1
      animation.stiffness = curve.omega * curve.omega
      animation.damping = 2 * curve.zeta * curve.omega
      animation.initialVelocity = relative[index]
      animation.fromValue = part.layerValue(a[index])
      animation.toValue = part.layerValue(b[index])
      animation.duration = animation.settlingDuration
      layer.add(animation, forKey: "fluid.\(part.keyPath)")
    }
    CATransaction.commit()
  }

  func stop(view: any HybridViewSpec) throws -> FluidTransform? {
    let target = view.view
    guard let state = states.object(forKey: target), state.run != nil else { return nil }
    let now = current(state, target)
    state.model = now
    apply(now, to: target.layer)
    finish(state, target, finished: false)
    return now
  }

  func current(view: any HybridViewSpec) throws -> FluidTransform {
    let target = view.view
    return current(stateOf(target), target)
  }

  // MARK: Helpers

  private func stateOf(_ view: UIView) -> State {
    if let state = states.object(forKey: view) { return state }
    // A view Fluid has not moved yet: start from what Nitro UI set on it.
    let layer = view.layer
    let read = { (keyPath: String) in (layer.value(forKeyPath: keyPath) as? NSNumber)?.doubleValue ?? 0 }
    let state = State(model: FluidTransform(
      x: Double(layer.transform.m41),
      y: Double(layer.transform.m42),
      scale: read("transform.scale.x"),
      rotationY: read("transform.rotation.y") * 180 / .pi,
      rotationZ: read("transform.rotation.z") * 180 / .pi))
    states.setObject(state, forKey: view)
    return state
  }

  private func current(_ state: State, _ view: UIView) -> FluidTransform {
    guard let run = state.run else { return state.model }
    return run.at(CACurrentMediaTime())
  }

  /** Ends the running spring, if any: removes its animations and calls its onEnd once. */
  private func finish(_ state: State, _ view: UIView, finished: Bool) {
    guard let run = state.run else { return }
    state.run = nil
    if !finished {
      for part in FluidPart.all { view.layer.removeAnimation(forKey: "fluid.\(part.keyPath)") }
    }
    do {
      try run.onEnd.callSync(finished)
    } catch {
      UIErrorHandler.report(error)
    }
  }

  /** Sets the layer's model transform through the key paths, so Core Animation composes it the way it animates it. */
  private func apply(_ transform: FluidTransform, to layer: CALayer) {
    var base = CATransform3DIdentity
    base.m34 = perspective > 0 ? CGFloat(-1 / perspective) : 0
    layer.transform = base
    let parts = transform.parts
    for (index, part) in FluidPart.all.enumerated() {
      layer.setValue(part.layerValue(parts[index]), forKeyPath: part.keyPath)
    }
  }
}

/** One part of a FluidTransform and the key path it animates. Order matches `FluidTransform.parts`. */
private struct FluidPart {
  let keyPath: String
  let isAngle: Bool

  static let all = [
    FluidPart(keyPath: "transform.translation.x", isAngle: false),
    FluidPart(keyPath: "transform.translation.y", isAngle: false),
    FluidPart(keyPath: "transform.scale", isAngle: false),
    FluidPart(keyPath: "transform.rotation.y", isAngle: true),
    FluidPart(keyPath: "transform.rotation.z", isAngle: true),
  ]

  func layerValue(_ value: Double) -> NSNumber {
    // Degrees in JavaScript, radians in Core Animation. A scale of 0 is kept off 0, as Nitro UI's setScale does.
    if isAngle { return NSNumber(value: value * .pi / 180) }
    if keyPath == "transform.scale" && value == 0 { return NSNumber(value: 0.00001) }
    return NSNumber(value: value)
  }
}

private extension FluidTransform {
  var parts: [Double] { [x, y, scale, rotationY, rotationZ] }

  init(parts: [Double]) {
    self.init(x: parts[0], y: parts[1], scale: parts[2], rotationY: parts[3], rotationZ: parts[4])
  }
}
