/**
 * The built-in shaders. There is no way to send shader source from
 * JavaScript: each name is written once in Metal (ios/ShaderSources.swift)
 * and once in AGSL (android/.../ShaderSources.kt).
 *
 * - `breath`: a soft round orb whose size follows the phase (0 small, 1 full).
 * - `thinking`: a band of light that travels across the view, for an AI that is working.
 * - `noise`: calm animated grain.
 * - `sphere`: a few hundred dots on a Fibonacci lattice over a slowly
 *   turning sphere, shaded by depth. The phase swells its size and light.
 * - `cube`: a grid of dots on each face of a slowly turning cube, shaded by
 *   depth. The phase swells it.
 * - `bloom`: rings of dots that open like a flower as the phase goes from 0
 *   (closed) to 1 (wide open, each dot drifting a little).
 *
 * `sphere`, `cube` and `bloom` read `count` and `dotSize`; with `idle` they
 * breathe slowly on their own clock and ignore the phase.
 */
export type ShaderName = 'breath' | 'thinking' | 'noise' | 'sphere' | 'cube' | 'bloom'
