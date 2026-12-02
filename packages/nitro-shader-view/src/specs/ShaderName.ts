/**
 * The built-in shaders. There is no way to send shader source from
 * JavaScript: each name is written once in Metal (ios/ShaderSources.swift)
 * and once in AGSL (android/.../ShaderSources.kt).
 *
 * - `breath`: a soft round orb whose size follows the phase (0 small, 1 full).
 * - `thinking`: a band of light that travels across the view, for an AI that is working.
 * - `noise`: calm animated grain.
 */
export type ShaderName = 'breath' | 'thinking' | 'noise'
