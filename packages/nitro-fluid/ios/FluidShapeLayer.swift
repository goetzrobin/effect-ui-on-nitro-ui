//
//  FluidShapeLayer.swift
//  NitroFluid
//
//  `shape`: a closed outline drawn under a view's content, which turns from
//  one outline into the next as a spring Core Animation runs.
//
//  The outline is a CAShapeLayer put under the view's own sublayers (so the
//  view's subviews, such as a label, stay on top). Its `path` is animated
//  with one CASpringAnimation from what is on screen now to the new path.
//  Core Animation can only blend two paths that have the same elements in
//  the same order, so JavaScript sends every outline with the same number
//  of points and each one becomes a move and the same count of lines.
//
//  All calls come on the main thread, which is the JavaScript thread.
//

internal import NitroModules
internal import NitroUIRenderer
import QuartzCore
internal import UIKit

/// The shape layer Fluid put on each view. Weak keys: a view that goes away takes its layer with it.
private let shapeLayers = NSMapTable<UIView, CAShapeLayer>.weakToStrongObjects()

extension HybridFluid {
  func shape(view: any HybridViewSpec, shape: FluidShape, spring: FluidSpring) throws {
    let target = view.view
    let path = fluidPath(shape.points)
    let fill = fluidColor(shape.fill)
    let stroke = fluidColor(shape.stroke)
    let lineWidth = CGFloat(max(0, shape.lineWidth))

    guard let layer = shapeLayers.object(forKey: target) else {
      // The first outline: put it there at once.
      let made = CAShapeLayer()
      made.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
      made.masksToBounds = false
      made.lineCap = .round
      made.lineJoin = .round
      made.path = path
      made.fillColor = fill
      made.strokeColor = stroke
      made.lineWidth = lineWidth
      target.layer.insertSublayer(made, at: 0)
      shapeLayers.setObject(made, forKey: target)
      return
    }

    // From what is on screen now, so a turn caught halfway carries on from there.
    let fromPath = layer.presentation()?.path ?? layer.path
    let fromFill = layer.presentation()?.fillColor ?? layer.fillColor
    let fromStroke = layer.presentation()?.strokeColor ?? layer.strokeColor
    layer.removeAnimation(forKey: "fluid.shape")
    layer.removeAnimation(forKey: "fluid.fill")
    layer.removeAnimation(forKey: "fluid.stroke")

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer.path = path
    layer.fillColor = fill
    layer.strokeColor = stroke
    layer.lineWidth = lineWidth
    CATransaction.commit()

    guard spring.duration > 0, let fromPath, fromPath.elementCount == path.elementCount else { return }
    let curve = FluidSpringCurve(duration: spring.duration, dampingRatio: spring.dampingRatio)
    let animations: [(String, Any?, Any?)] = [
      ("path", fromPath, path),
      ("fillColor", fromFill, fill),
      ("strokeColor", fromStroke, stroke),
    ]
    for (keyPath, from, to) in animations {
      let animation = CASpringAnimation(keyPath: keyPath)
      animation.mass = 1
      animation.stiffness = curve.omega * curve.omega
      animation.damping = 2 * curve.zeta * curve.omega
      animation.fromValue = from
      animation.toValue = to
      animation.duration = animation.settlingDuration
      layer.add(animation, forKey: keyPath == "path" ? "fluid.shape" : keyPath == "fillColor" ? "fluid.fill" : "fluid.stroke")
    }
  }
}

/// x, y, x, y, ... as one closed path: a move, then a line to each point.
private func fluidPath(_ points: [Double]) -> CGPath {
  let path = CGMutablePath()
  let count = points.count / 2
  guard count > 0 else { return path }
  path.move(to: CGPoint(x: points[0], y: points[1]))
  for index in 1..<max(count, 1) {
    path.addLine(to: CGPoint(x: points[2 * index], y: points[2 * index + 1]))
  }
  path.closeSubpath()
  return path
}

/// 0xRRGGBBAA as a CGColor; 0 is no colour.
private func fluidColor(_ value: Double) -> CGColor? {
  let bits = UInt32(truncatingIfNeeded: Int64(value))
  if bits == 0 { return nil }
  return CGColor(
    srgbRed: CGFloat((bits >> 24) & 0xff) / 255,
    green: CGFloat((bits >> 16) & 0xff) / 255,
    blue: CGFloat((bits >> 8) & 0xff) / 255,
    alpha: CGFloat(bits & 0xff) / 255)
}

private extension CGPath {
  /// How many elements the path has: a move, its lines and the close.
  var elementCount: Int {
    var count = 0
    applyWithBlock { _ in count += 1 }
    return count
  }
}
