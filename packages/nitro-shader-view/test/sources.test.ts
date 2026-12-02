/**
 * The shaders are written twice, in Metal and in AGSL, and neither can be
 * compiled here. This checks that the two stay in step with the spec and
 * with each other: every shader name has both versions, and the uniforms
 * have the same names in the same order everywhere the native code sets
 * them.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

const spec = read('src/specs/ShaderName.ts')
const metal = read('ios/ShaderSources.swift')
const swiftUniforms = read('ios/ShaderSurface.swift')
const kotlin = read('android/src/main/java/com/margelo/nitro/shader/ShaderSources.kt')
const kotlinSurface = read('android/src/main/java/com/margelo/nitro/shader/ShaderSurface.kt')

const names = [...spec.match(/export type ShaderName = (.*)/)![1]!.matchAll(/'(\w+)'/g)].map(match => match[1]!)

const fieldsOf = (source: string, struct: RegExp): Array<string> => {
  const body = source.match(struct)![1]!
  return [...body.matchAll(/^\s*(?:var\s+)?(?:float[24]?\s+)?(\w+)\s*[:;]/gm)].map(match => match[1]!)
}

describe('the built-in shaders', () => {
  it('the spec names three shaders', () => {
    expect(names).toEqual(['breath', 'thinking', 'noise'])
  })

  it.each(['breath', 'thinking', 'noise'])('%s has a Metal fragment function and an AGSL program', name => {
    expect(metal).toMatch(new RegExp(`fragment float4 ${name}_fragment\\(`))
    expect(kotlin).toMatch(new RegExp(`const val ${name.toUpperCase()} = COMMON \\+ """\\s*half4 main\\(float2 px\\)`))
    expect(kotlin).toContain(`ShaderName.${name.toUpperCase()} -> ${name.toUpperCase()}`)
  })

  it('the uniforms match: Metal struct, Swift struct, AGSL declarations and the Kotlin setters, in order', () => {
    const msl = fieldsOf(metal, /struct Uniforms \{([^}]*)\}/)
    const swift = fieldsOf(swiftUniforms, /struct ShaderUniforms \{([^}]*)\}/)
    const agsl = [...kotlin.matchAll(/^uniform float[24]? (\w+);/gm)].map(match => match[1]!)
    const setters = [...kotlinSurface.matchAll(/setFloatUniform\("(\w+)"/g)].map(match => match[1]!)
    expect(msl).toEqual(['size', 'time', 'phase', 'intensity', 'color', 'backdrop'])
    expect(swift).toEqual(msl)
    expect(agsl).toEqual(msl)
    expect(setters).toEqual(msl)
  })
})
