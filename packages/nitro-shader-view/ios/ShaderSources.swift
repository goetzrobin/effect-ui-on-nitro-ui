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
  float count;
  float dotSize;
  float idle;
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

// The breath, 0 to 1: the phase the native clock eases, or with `idle` a
// slow cycle of its own (10 seconds), so a preview breathes with no
// JavaScript at all.
static float breathOf(constant Uniforms &u) {
  if (u.idle > 0.5) return 0.5 - 0.5 * cos(u.time * 6.2831853 / 10.0);
  return clamp(u.phase, 0.0, 1.0);
}

// Turns about the vertical and the horizontal axis. y is up, z towards the eye.
static float3 turnY(float3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return float3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

static float3 turnX(float3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return float3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}

// How much of a round dot of `radius` covers a pixel `dist` from its middle, smoothed over one pixel.
static float dotAt(float dist, float radius, float pixel) {
  return 1.0 - smoothstep(radius - pixel, radius + pixel, dist);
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

// Dots on a Fibonacci lattice over a turning sphere. For this pixel, the
// points of the sphere in front and behind are turned back into the
// sphere's own space; the lattice numbers its points by height, so only the
// few points near that height can touch the pixel. Near the edge more can,
// so the window grows there. Front dots are larger and darker than back ones.
fragment float4 sphere_fragment(VOut in [[stage_in]], constant Uniforms &u [[buffer(0)]]) {
  float2 px = in.uv * u.size;
  float side = min(u.size.x, u.size.y);
  float2 q = (px - u.size * 0.5) / side;
  float b = breathOf(u);
  float R = mix(0.33, 0.41, b);
  float2 s = float2(q.x, -q.y) / R;
  float n = clamp(floor(u.count), 16.0, 500.0);
  float rho = max(u.dotSize, 0.002) / R;
  float big = rho * 1.2;
  float l = length(s);
  if (l > 1.0 + 2.0 * big) return over(u.backdrop, u.color.rgb, 0.0);
  float pixel = 1.0 / (side * R);
  float spin = u.time * 0.22;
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
      if (k > 2 * window) break;
      int i = centre - window + k;
      if (i >= 0 && float(i) < n) {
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
  return over(u.backdrop, u.color.rgb, best * u.intensity);
}

// A grid of dots on each face of a turning cube. The ray through this pixel
// is turned into the cube's own space and meets the cube twice, in front
// and behind; at each, the nearest grid dot on that face is drawn.
fragment float4 cube_fragment(VOut in [[stage_in]], constant Uniforms &u [[buffer(0)]]) {
  float2 px = in.uv * u.size;
  float side = min(u.size.x, u.size.y);
  float2 q = (px - u.size * 0.5) / side;
  float b = breathOf(u);
  float L = mix(0.21, 0.255, b);
  float2 s = float2(q.x, -q.y) / L;
  if (length(s) > 1.9) return over(u.backdrop, u.color.rgb, 0.0);
  float g = clamp(floor(sqrt(max(u.count, 24.0) / 6.0) + 0.5), 3.0, 14.0);
  float rho = max(u.dotSize, 0.002) / L;
  float pixel = 1.0 / (side * L);
  float spin = u.time * 0.2;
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
  return over(u.backdrop, u.color.rgb, best * u.intensity);
}

// Rings of dots around a middle dot, opening like a flower: at phase 0 the
// rings sit close together, at 1 they are spread wide, turned a little
// against each other, and each dot drifts on its own.
fragment float4 bloom_fragment(VOut in [[stage_in]], constant Uniforms &u [[buffer(0)]]) {
  float2 px = in.uv * u.size;
  float side = min(u.size.x, u.size.y);
  float2 q = (px - u.size * 0.5) / side;
  float b = breathOf(u);
  float open = u.idle > 0.5 ? mix(0.3, 0.75, b) : b;
  float rho = max(u.dotSize, 0.002);
  float pixel = 1.0 / side;
  float r = length(q);
  float angle = atan2(q.y, q.x);
  float loose = smoothstep(0.6, 1.0, open);
  float best = dotAt(r, rho, pixel);
  for (int k = 1; k <= 5; k++) {
    float fk = float(k);
    float ring = mix(0.035 * fk, 0.02 + 0.085 * fk, open);
    if (abs(r - ring) < rho + 0.04) {
      float dots = 2.0 + 6.0 * fk;
      float gap = 6.2831853 / dots;
      float twist = fk * 0.35 + open * 0.6 * (fmod(fk, 2.0) < 0.5 ? 1.0 : -1.0);
      float j0 = floor((angle - twist) / gap + 0.5);
      for (int m = -1; m <= 1; m++) {
        float j = j0 + float(m);
        float a = twist + j * gap;
        float seed = fract(sin(fk * 12.9898 + fmod(j + dots * 10.0, dots) * 78.233) * 43758.5453);
        float2 drift = loose * 0.022 * float2(sin(u.time * 0.7 + seed * 6.2831853), cos(u.time * 0.55 + seed * 12.566));
        float2 c = ring * float2(cos(a), sin(a)) + drift;
        best = max(best, dotAt(length(q - c), rho, pixel));
      }
    }
  }
  return over(u.backdrop, u.color.rgb, best * u.intensity);
}
"""
