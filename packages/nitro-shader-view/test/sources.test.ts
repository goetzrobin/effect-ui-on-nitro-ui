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
  it('the spec names six shaders', () => {
    expect(names).toEqual(['breath', 'thinking', 'noise', 'sphere', 'cube', 'bloom'])
  })

  it.each(['breath', 'thinking', 'noise', 'sphere', 'cube', 'bloom'])('%s has a Metal fragment function and an AGSL program', name => {
    expect(metal).toMatch(new RegExp(`fragment float4 ${name}_fragment\\(`))
    expect(kotlin).toMatch(new RegExp(`const val ${name.toUpperCase()} = COMMON \\+ """\\s*half4 main\\(float2 px\\)`))
    expect(kotlin).toContain(`ShaderName.${name.toUpperCase()} -> ${name.toUpperCase()}`)
  })

  it('the uniforms match: Metal struct, Swift struct, AGSL declarations and the Kotlin setters, in order', () => {
    const msl = fieldsOf(metal, /struct Uniforms \{([^}]*)\}/)
    const swift = fieldsOf(swiftUniforms, /struct ShaderUniforms \{([^}]*)\}/)
    const agsl = [...kotlin.matchAll(/^uniform float[24]? (\w+);/gm)].map(match => match[1]!)
    const setters = [...kotlinSurface.matchAll(/setFloatUniform\("(\w+)"/g)].map(match => match[1]!)
    expect(msl).toEqual(['size', 'time', 'phase', 'intensity', 'color', 'backdrop', 'count', 'dotSize', 'idle'])
    expect(swift).toEqual(msl)
    expect(agsl).toEqual(msl)
    expect(setters).toEqual(msl)
  })

  it('the dot shaders read the dot uniforms, and each draws dots', () => {
    for (const name of ['sphere', 'cube', 'bloom']) {
      const mslBody = metal.split(`fragment float4 ${name}_fragment(`)[1]!.split('\nfragment ')[0]!
      const agslBody = kotlin.split(`const val ${name.toUpperCase()} = COMMON + """`)[1]!.split('"""')[0]!
      for (const body of [mslBody, agslBody]) {
        expect(body).toMatch(/dotSize/)
        expect(body).toMatch(/breathOf\(/)
      }
    }
    // The breath reads idle in both: a preview breathes on its own clock.
    expect(metal.split('static float breathOf(')[1]!.split('}')[0]).toMatch(/u\.idle > 0\.5/)
    expect(kotlin.split('float breathOf(')[1]!.split('}')[0]).toMatch(/idle > 0\.5/)
  })

  it('the Swift and Kotlin views pass the dot parameters to the surface', () => {
    const swiftView = read('ios/HybridShaderView.swift')
    const kotlinView = read('android/src/main/java/com/margelo/nitro/shader/HybridShaderView.kt')
    for (const key of ['count', 'dotSize', 'idle']) {
      expect(swiftView).toMatch(new RegExp(`var ${key}\\b[^\\n]*\\n\\s*didSet \\{ view\\.${key} =`))
      expect(kotlinView).toMatch(new RegExp(`override var ${key}\\b[^\\n]*\\n\\s*set\\(value\\) \\{ field = value; surface\\.${key} =`))
    }
  })
})
