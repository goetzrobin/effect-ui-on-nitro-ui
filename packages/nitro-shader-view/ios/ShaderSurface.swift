internal import MetalKit
internal import UIKit

/// The UIView behind a shader view. An MTKView fills it and draws the
/// shader on the display's own clock; children sit above it. Without Metal
/// it shows its colour, flat (every iPhone that runs iOS 16 has Metal).
final class ShaderSurface: UIView, MTKViewDelegate {
  static let device: MTLDevice? = MTLCreateSystemDefaultDevice()
  static var isGpu: Bool { device != nil }

  var shader: ShaderName = .noise { didSet { pipeline = nil; redrawIfPaused() } }
  var color = SIMD4<Float>(0.07, 0.07, 0.07, 1) { didSet { colorsChanged() } }
  var backdrop = SIMD4<Float>(1, 1, 1, 1) { didSet { colorsChanged() } }
  var intensity: Float = 1 { didSet { redrawIfPaused() } }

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

  func draw(in view: MTKView) {
    clock.tick()
    guard let queue, let pass = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
          let pipeline = pipelineState(view), let buffer = queue.makeCommandBuffer(),
          let encoder = buffer.makeRenderCommandEncoder(descriptor: pass)
    else { return }
    var uniforms = ShaderUniforms(
      size: SIMD2<Float>(Float(view.drawableSize.width), Float(view.drawableSize.height)),
      time: Float(clock.seconds.truncatingRemainder(dividingBy: 3600)),
      phase: clock.phase,
      intensity: intensity,
      color: color,
      backdrop: backdrop
    )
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

/// Must match `struct Uniforms` in ShaderSources.swift: float2, float, float, float, then two float4.
struct ShaderUniforms {
  var size: SIMD2<Float>
  var time: Float
  var phase: Float
  var intensity: Float
  var color: SIMD4<Float>
  var backdrop: SIMD4<Float>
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
