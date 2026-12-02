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
uniform float count;
uniform float dotSize;
uniform float idle;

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

// The breath, 0 to 1: the eased phase, or with `idle` a slow 10 second cycle of its own.
float breathOf() {
  if (idle > 0.5) return 0.5 - 0.5 * cos(time * 6.2831853 / 10.0);
  return clamp(phase, 0.0, 1.0);
}

float3 turnY(float3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return float3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

float3 turnX(float3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return float3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}

float dotAt(float dist, float radius, float pixel) {
  return 1.0 - smoothstep(radius - pixel, radius + pixel, dist);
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

  // Dots on a Fibonacci lattice over a turning sphere. AGSL loops need a
  // fixed bound, so the window test is inside the loop rather than a break.
  const val SPHERE = COMMON + """
half4 main(float2 px) {
  float side = min(size.x, size.y);
  float2 q = (px - size * 0.5) / side;
  float b = breathOf();
  float R = mix(0.33, 0.41, b);
  float2 s = float2(q.x, -q.y) / R;
  float n = clamp(floor(count), 16.0, 500.0);
  float rho = max(dotSize, 0.002) / R;
  float big = rho * 1.2;
  float l = length(s);
  if (l > 1.0 + 2.0 * big) return over(backdrop, color.rgb, 0.0);
  float pixel = 1.0 / (side * R);
  float spin = time * 0.22;
  float tilt = 0.38;
  float inner = sqrt(max(0.0, 1.0 - pow(max(l - big, 0.0), 2.0)));
  float outer = sqrt(max(0.0, 1.0 - pow(min(l + big, 1.0), 2.0)));
  int window = int(min(44.0, ceil((big + inner - outer) * n * 0.5) + 1.0));
  float best = 0.0;
  for (int h = 0; h < 2; h++) {
    float facing = h == 0 ? 1.0 : -1.0;
    float3 v = l < 1.0 ? float3(s, facing * sqrt(1.0 - l * l)) : float3(s / l, 0.0);
    float3 o = turnY(turnX(v, -tilt), -spin);
    int centre = int(floor(((1.0 - o.y) * n - 1.0) * 0.5 + 0.5));
    for (int k = 0; k <= 88; k++) {
      int i = centre - window + k;
      if (k <= 2 * window && i >= 0 && float(i) < n) {
        float fi = float(i);
        float y = 1.0 - (2.0 * fi + 1.0) / n;
        float r = sqrt(max(0.0, 1.0 - y * y));
        float phi = fi * 2.39996323;
        float3 d = turnX(turnY(float3(r * cos(phi), y, r * sin(phi)), spin), tilt);
        float depth = d.z * 0.5 + 0.5;
        float cover = dotAt(length(d.xy - s), rho * mix(0.45, 1.2, depth), pixel);
        float light = mix(0.12, 1.0, depth * depth) * mix(0.7, 1.0, b);
        best = max(best, cover * light);
      }
    }
  }
  return over(backdrop, color.rgb, best * intensity);
}
"""

  // A grid of dots on each face of a turning cube.
  const val CUBE = COMMON + """
half4 main(float2 px) {
  float side = min(size.x, size.y);
  float2 q = (px - size * 0.5) / side;
  float b = breathOf();
  float L = mix(0.21, 0.255, b);
  float2 s = float2(q.x, -q.y) / L;
  if (length(s) > 1.9) return over(backdrop, color.rgb, 0.0);
  float g = clamp(floor(sqrt(max(count, 24.0) / 6.0) + 0.5), 3.0, 14.0);
  float rho = max(dotSize, 0.002) / L;
  float pixel = 1.0 / (side * L);
  float spin = time * 0.2;
  float tilt = 0.5;
  float3 ro = turnY(turnX(float3(s, 4.0), -tilt), -spin);
  float3 rd = turnY(turnX(float3(0.0, 0.0, -1.0), -tilt), -spin) + float3(1e-5);
  // A box a dot's width larger than the cube, so dots on its edges are drawn whole.
  float e = 1.0 + rho * 1.3;
  float3 t0 = (-e - ro) / rd;
  float3 t1 = (e - ro) / rd;
  float3 tmin = min(t0, t1);
  float3 tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), tmin.z);
  float tf = min(min(tmax.x, tmax.y), tmax.z);
  float best = 0.0;
  if (tn <= tf) {
    for (int h = 0; h < 2; h++) {
      float3 p = clamp(ro + rd * (h == 0 ? tn : tf), -1.0, 1.0);
      float3 a = abs(p);
      float3 cell = clamp(floor((p + 1.0) * 0.5 * (g - 1.0) + 0.5) / (g - 1.0) * 2.0 - 1.0, -1.0, 1.0);
      float3 dot3 = a.x >= a.y && a.x >= a.z ? float3(sign(p.x), cell.y, cell.z)
        : (a.y >= a.z ? float3(cell.x, sign(p.y), cell.z) : float3(cell.x, cell.y, sign(p.z)));
      float3 d = turnX(turnY(dot3, spin), tilt);
      float depth = clamp(d.z / 1.732 * 0.5 + 0.5, 0.0, 1.0);
      float cover = dotAt(length(d.xy - s), rho * mix(0.5, 1.2, depth), pixel);
      float light = mix(0.15, 1.0, depth * depth) * mix(0.7, 1.0, b);
      best = max(best, cover * light);
    }
  }
  return over(backdrop, color.rgb, best * intensity);
}
"""

  // Rings of dots around a middle dot, opening like a flower.
  const val BLOOM = COMMON + """
half4 main(float2 px) {
  float side = min(size.x, size.y);
  float2 q = (px - size * 0.5) / side;
  float b = breathOf();
  float open = idle > 0.5 ? mix(0.3, 0.75, b) : b;
  float rho = max(dotSize, 0.002);
  float pixel = 1.0 / side;
  float r = length(q);
  float angle = atan(q.y, q.x);
  float loose = smoothstep(0.6, 1.0, open);
  float best = dotAt(r, rho, pixel);
  for (int k = 1; k <= 5; k++) {
    float fk = float(k);
    float ring = mix(0.035 * fk, 0.02 + 0.085 * fk, open);
    if (abs(r - ring) < rho + 0.04) {
      float dots = 2.0 + 6.0 * fk;
      float gap = 6.2831853 / dots;
      float twist = fk * 0.35 + open * 0.6 * (mod(fk, 2.0) < 0.5 ? 1.0 : -1.0);
      float j0 = floor((angle - twist) / gap + 0.5);
      for (int m = -1; m <= 1; m++) {
        float j = j0 + float(m);
        float a = twist + j * gap;
        float seed = fract(sin(fk * 12.9898 + mod(j + dots * 10.0, dots) * 78.233) * 43758.5453);
        float2 drift = loose * 0.022 * float2(sin(time * 0.7 + seed * 6.2831853), cos(time * 0.55 + seed * 12.566));
        float2 c = ring * float2(cos(a), sin(a)) + drift;
        best = max(best, dotAt(length(q - c), rho, pixel));
      }
    }
  }
  return over(backdrop, color.rgb, best * intensity);
}
"""

  fun of(name: ShaderName): String =
    when (name) {
      ShaderName.BREATH -> BREATH
      ShaderName.THINKING -> THINKING
      ShaderName.NOISE -> NOISE
      ShaderName.SPHERE -> SPHERE
      ShaderName.CUBE -> CUBE
      ShaderName.BLOOM -> BLOOM
    }
}
