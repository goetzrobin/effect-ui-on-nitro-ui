package com.margelo.nitro.shader

// The built-in shaders, in AGSL (Android 13 and later). The Metal versions
// are in ios/ShaderSources.swift; keep the two alike. Uniform names match
// the Metal `Uniforms` struct. AGSL gives each pixel in pixels, top left
// first, so `uv = coord / size` is the same uv as on iOS.
internal object ShaderSources {
  private const val COMMON = """
uniform float2 size;
uniform float time;
uniform float phase;
uniform float intensity;
uniform float4 color;
uniform float4 backdrop;

float hash(float2 p) {
  return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453);
}

float valueNoise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + float2(1, 0)), u.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), u.x), u.y);
}

half4 over(float4 back, float3 rgb, float amount) {
  float3 c = mix(back.rgb, rgb, amount);
  float a = mix(back.a, 1.0, amount);
  return half4(half3(c * a), half(a));
}
"""

  // A soft orb. Its radius follows the phase: 0 small, 1 full.
  const val BREATH = COMMON + """
half4 main(float2 px) {
  float side = min(size.x, size.y);
  float2 d = (px - size * 0.5) / side;
  float dist = length(d);
  float p = clamp(phase, 0.0, 1.0);
  float angle = atan(d.y, d.x);
  float radius = mix(0.2, 0.44, p) + 0.004 * sin(angle * 3.0 + time * 0.8);
  float soft = 0.012 + 0.02 * (1.0 - p);
  float body = 1.0 - smoothstep(radius - soft, radius + soft, dist);
  float glow = exp(-max(dist - radius, 0.0) * 18.0) * 0.25 * intensity * (1.0 - body);
  float light = 0.18 * (1.0 - clamp(dist / max(radius, 0.001), 0.0, 1.0));
  float3 orb = mix(color.rgb, float3(1.0), light);
  return over(backdrop, orb, clamp(body + glow, 0.0, 1.0));
}
"""

  // A band of light that travels across the view, then a short rest.
  const val THINKING = COMMON + """
half4 main(float2 px) {
  float2 uv = px / size;
  float cycle = fract(time / 1.8);
  float centre = cycle * 1.8 - 0.4;
  float x = (uv.x - centre) / 0.16;
  float band = exp(-x * x);
  float base = 0.12 * intensity;
  float grain = (hash(floor(px * 0.5) + floor(time * 10.0)) - 0.5) * 0.03;
  return over(backdrop, color.rgb, clamp(base + band * 0.75 * intensity + grain, 0.0, 1.0));
}
"""

  // Slow clouds with a fine grain over them.
  const val NOISE = COMMON + """
half4 main(float2 px) {
  float side = min(size.x, size.y);
  float2 q = px / (side * 0.35) + float2(time * 0.04, time * 0.025);
  float clouds = 0.6 * valueNoise(q) + 0.3 * valueNoise(q * 2.1 + 3.7) + 0.1 * valueNoise(q * 4.3 - 1.3);
  float grain = hash(floor(px * 0.5) + floor(time * 12.0)) - 0.5;
  float amount = clamp((clouds * 0.35 + grain * 0.08) * intensity, 0.0, 1.0);
  return over(backdrop, color.rgb, amount);
}
"""

  fun of(name: ShaderName): String =
    when (name) {
      ShaderName.BREATH -> BREATH
      ShaderName.THINKING -> THINKING
      ShaderName.NOISE -> NOISE
    }
}
