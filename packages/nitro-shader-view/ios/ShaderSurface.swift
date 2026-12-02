internal import MetalKit
internal import UIKit

/// The UIView behind a shader view. An MTKView fills it and draws the
/// shader on the display's own clock; children sit above it. Without Metal
/// it shows its colour, flat (every iPhone that runs iOS 16 has Metal).
final class ShaderSurface: UIView, MTKViewDelegate {
  static let device: MTLDevice? = MTLCreateSystemDefaultDevice()
  static var isGpu: Bool { device != nil }

  var shader: ShaderName = .noise { didSet { pipeline = nil; redrawIfPaused() } }
  var color = SIMD4<Float>(0.07, 0.07, 0.07, 1) {
    didSet {
      // Once the view has drawn, a new colour eases in from what is on screen.
      colorFrom = hasDrawn ? colorShown(at: clock.seconds, towards: oldValue) : color
      colorSince = clock.seconds
      colorsChanged()
    }
  }
  var backdrop = SIMD4<Float>(1, 1, 1, 1) { didSet { colorsChanged() } }
  var intensity: Float = 1 { didSet { redrawIfPaused() } }
  var count: Float = 300 { didSet { redrawIfPaused() } }
  var dotSize: Float = 0.012 { didSet { redrawIfPaused() } }
  var idle = false { didSet { redrawIfPaused() } }

  /// How long a colour change takes, in seconds of the shader's clock.
  static let colorSeconds = 0.8
  private var colorFrom = SIMD4<Float>(0.07, 0.07, 0.07, 1)
  private var colorSince: Double = -100
  private var hasDrawn = false

  private var clock = ShaderClock()
  private let metal: MTKView?
  private var queue: MTLCommandQueue?
  private var pipeline: MTLRenderPipelineState?

  init() {
    if let device = Self.device {
      let view = MTKView(frame: .zero, device: device)
      view.colorPixelFormat = .bgra8Unorm
      view.framebufferOnly = true
      view.isOpaque = false
      view.backgroundColor = .clear
      view.preferredFramesPerSecond = 60
      view.autoResizeDrawable = true
      view.isUserInteractionEnabled = false
      metal = view
      queue = device.makeCommandQueue()
    } else {
      metal = nil
    }
    super.init(frame: .zero)
    if let metal {
      metal.delegate = self
      addSubview(metal)
    }
    colorsChanged()
  }

  required init?(coder: NSCoder) { fatalError("not used") }

  override func layoutSubviews() {
    super.layoutSubviews()
    metal?.frame = bounds
  }

  // A view off screen does not need frames.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    metal?.isPaused = window == nil || clock.paused
  }

  func setPaused(_ paused: Bool) {
    clock.setPaused(paused)
    metal?.isPaused = window == nil || paused
  }

  func setPhaseTarget(_ target: Float, seconds: Double) {
    clock.setPhaseTarget(target, seconds: seconds)
    redrawIfPaused()
  }

  private func colorsChanged() {
    if metal == nil {
      backgroundColor = UIColor(red: CGFloat(color.x), green: CGFloat(color.y), blue: CGFloat(color.z), alpha: CGFloat(color.w))
    }
    redrawIfPaused()
  }

  /// A paused view draws once more so a new parameter shows.
  private func redrawIfPaused() {
    if let metal, metal.isPaused, window != nil { metal.draw() }
  }

  // MARK: MTKViewDelegate

  func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

  /// The colour on screen at `seconds`: eased from the last one to the new one.
  private func colorShown(at seconds: Double, towards target: SIMD4<Float>? = nil) -> SIMD4<Float> {
    let to = target ?? color
    let t = Float(max(0, min(1, (seconds - colorSince) / Self.colorSeconds)))
    let k = t * t * (3 - 2 * t)
    return colorFrom + (to - colorFrom) * k
  }

  /// Whether any of the view shows in its window. A view scrolled out of
  /// sight keeps its place in the window, so it is checked each frame.
  private var isOnScreen: Bool {
    guard let window, !isHidden, alpha > 0 else { return false }
    return convert(bounds, to: window).intersects(window.bounds)
  }

  func draw(in view: MTKView) {
    clock.tick()
    // Out of sight (a card scrolled away): no GPU work this frame.
    guard isOnScreen else { return }
    guard let queue, let pass = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
          let pipeline = pipelineState(view), let buffer = queue.makeCommandBuffer(),
          let encoder = buffer.makeRenderCommandEncoder(descriptor: pass)
    else { return }
    var uniforms = ShaderUniforms(
      size: SIMD2<Float>(Float(view.drawableSize.width), Float(view.drawableSize.height)),
      time: Float(clock.seconds.truncatingRemainder(dividingBy: 3600)),
      phase: clock.phase,
      intensity: intensity,
      color: colorShown(at: clock.seconds),
      backdrop: backdrop,
      count: count,
      dotSize: dotSize,
      idle: idle ? 1 : 0
    )
    hasDrawn = true
    encoder.setRenderPipelineState(pipeline)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<ShaderUniforms>.stride, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    buffer.present(drawable)
    buffer.commit()
  }

  private func pipelineState(_ view: MTKView) -> MTLRenderPipelineState? {
    if let pipeline { return pipeline }
    guard let device = view.device, let library = ShaderLibrary.library(device) else { return nil }
    let descriptor = MTLRenderPipelineDescriptor()
    descriptor.vertexFunction = library.makeFunction(name: "shader_vertex")
    descriptor.fragmentFunction = library.makeFunction(name: "\(shader.stringValue)_fragment")
    descriptor.colorAttachments[0].pixelFormat = view.colorPixelFormat
    pipeline = try? device.makeRenderPipelineState(descriptor: descriptor)
    return pipeline
  }
}

/// Must match `struct Uniforms` in ShaderSources.swift: float2, float, float, float, two float4, then
/// three floats. Both lay out the same: the float4s start at 32 and 48, the last floats at 64, 68
/// and 72, and the struct takes 80 bytes.
struct ShaderUniforms {
  var size: SIMD2<Float>
  var time: Float
  var phase: Float
  var intensity: Float
  var color: SIMD4<Float>
  var backdrop: SIMD4<Float>
  var count: Float
  var dotSize: Float
  var idle: Float
}

/// The shaders are compiled once per app run, from the source in ShaderSources.swift.
enum ShaderLibrary {
  private static var cached: MTLLibrary?
  static func library(_ device: MTLDevice) -> MTLLibrary? {
    if let cached { return cached }
    cached = try? device.makeLibrary(source: shaderSource, options: nil)
    return cached
  }
}
