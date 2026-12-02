internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// The Nitro view: parameters from JavaScript go straight to the surface,
/// which draws on its own frame clock. Nothing here runs per frame.
final class HybridShaderView: HybridShaderViewSpec {
  typealias AllowedChildrenType = any View

  let view = ShaderSurface()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  static var isGpu: Bool { ShaderSurface.isGpu }

  override init() throws {
    try super.init()
  }

  var shader: ShaderName = .noise {
    didSet { view.shader = shader }
  }

  var color: Double = Double(0x111111ff) {
    didSet { view.color = rgba(color) }
  }

  var backdrop: Double = Double(0xffffffff) {
    didSet { view.backdrop = rgba(backdrop) }
  }

  var intensity: Double = 1 {
    didSet { view.intensity = Float(max(0, min(1, intensity))) }
  }

  var paused = false {
    didSet { view.setPaused(paused) }
  }

  var count: Double = 300 {
    didSet { view.count = Float(max(1, min(2000, count))) }
  }

  var dotSize: Double = 0.012 {
    didSet { view.dotSize = Float(max(0, min(0.2, dotSize))) }
  }

  var idle = false {
    didSet { view.idle = idle }
  }

  func setPhaseTarget(target: Double, seconds: Double) throws {
    view.setPhaseTarget(Float(target), seconds: max(0, seconds))
  }
}

/// 0xRRGGBBAA as four floats from 0 to 1.
func rgba(_ value: Double) -> SIMD4<Float> {
  let bits = UInt32(truncatingIfNeeded: Int64(value))
  return SIMD4<Float>(
    Float((bits >> 24) & 0xff) / 255,
    Float((bits >> 16) & 0xff) / 255,
    Float((bits >> 8) & 0xff) / 255,
    Float(bits & 0xff) / 255
  )
}
