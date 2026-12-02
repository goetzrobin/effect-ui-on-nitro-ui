// The built-in shaders, in Metal Shading Language. Compiled at run time
// from this fixed text (ShaderLibrary), so the package needs no .metal
// build step. JavaScript can pick a shader by name, never send source.
// The AGSL versions are in android/.../ShaderSources.kt; keep the two alike.

let shaderSource = """
#include <metal_stdlib>
using namespace metal;

struct Uniforms {
  float2 size;
  float time;
  float phase;
  float intensity;
  float4 color;
  float4 backdrop;
};

struct VOut {
  float4 position [[position]];
  float2 uv;
};

// One triangle that covers the view. uv is 0,0 top left to 1,1 bottom right.
vertex VOut shader_vertex(uint id [[vertex_id]]) {
  float2 p = float2(float((id << 1) & 2), float(id & 2));
  VOut out;
  out.position = float4(p * 2.0 - 1.0, 0.0, 1.0);
  out.uv = float2(p.x, 1.0 - p.y);
  return out;
}

static float hash(float2 p) {
  return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453);
}

static float valueNoise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + float2(1, 0)), u.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), u.x), u.y);
}

static float4 over(float4 backdrop, float3 color, float amount) {
  float3 rgb = mix(backdrop.rgb, color, amount);
  float a = mix(backdrop.a, 1.0, amount);
  return float4(rgb * a, a);
}

// A soft orb. Its radius follows the phase: 0 small, 1 full.
fragment float4 breath_fragment(VOut in [[stage_in]], constant Uniforms &u [[buffer(0)]]) {
  float2 px = in.uv * u.size;
  float side = min(u.size.x, u.size.y);
  float2 d = (px - u.size * 0.5) / side;
  float dist = length(d);
  float p = clamp(u.phase, 0.0, 1.0);
  float angle = atan2(d.y, d.x);
  float radius = mix(0.2, 0.44, p) + 0.004 * sin(angle * 3.0 + u.time * 0.8);
  float soft = 0.012 + 0.02 * (1.0 - p);
  float body = 1.0 - smoothstep(radius - soft, radius + soft, dist);
  float glow = exp(-max(dist - radius, 0.0) * 18.0) * 0.25 * u.intensity * (1.0 - body);
  float light = 0.18 * (1.0 - clamp(dist / max(radius, 0.001), 0.0, 1.0));
  float3 orb = mix(u.color.rgb, float3(1.0), light);
  return over(u.backdrop, orb, clamp(body + glow, 0.0, 1.0));
}

// A band of light that travels across the view, then a short rest.
fragment float4 thinking_fragment(VOut in [[stage_in]], constant Uniforms &u [[buffer(0)]]) {
  float cycle = fract(u.time / 1.8);
  float centre = cycle * 1.8 - 0.4;
  float x = (in.uv.x - centre) / 0.16;
  float band = exp(-x * x);
  float base = 0.12 * u.intensity;
  float grain = (hash(floor(in.uv * u.size * 0.5) + floor(u.time * 10.0)) - 0.5) * 0.03;
  return over(u.backdrop, u.color.rgb, clamp(base + band * 0.75 * u.intensity + grain, 0.0, 1.0));
}

// Slow clouds with a fine grain over them.
fragment float4 noise_fragment(VOut in [[stage_in]], constant Uniforms &u [[buffer(0)]]) {
  float2 px = in.uv * u.size;
  float side = min(u.size.x, u.size.y);
  float2 q = px / (side * 0.35) + float2(u.time * 0.04, u.time * 0.025);
  float clouds = 0.6 * valueNoise(q) + 0.3 * valueNoise(q * 2.1 + 3.7) + 0.1 * valueNoise(q * 4.3 - 1.3);
  float grain = hash(floor(px * 0.5) + floor(u.time * 12.0)) - 0.5;
  float amount = clamp((clouds * 0.35 + grain * 0.08) * u.intensity, 0.0, 1.0);
  return over(u.backdrop, u.color.rgb, amount);
}
"""
