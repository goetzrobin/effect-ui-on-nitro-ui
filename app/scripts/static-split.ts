// Shows how a Release build splits the app's JavaScript, without Xcode.
//
// A Release build puts some packages in framework.js, which Static Hermes
// compiles to C and then Xcode to native code, and the rest in app.js, which
// becomes Hermes bytecode. This script runs that same split (Nitro UI's own
// splitStaticFramework, read from the patched nitro-ui-bundler) and counts the
// modules of each package on each side.
//
//   bun run static-split                         # Nitro UI's default split
//   NITRO_STATIC_EFFECT=1 bun run static-split   # Effect in the framework too
//   bun run static-split --compile               # also run shermes on framework.js
//
// With NITRO_STATIC_EFFECT=1 it fails if any module of effect, @effect/ui or
// the host is left in app.js. The files go to .nitro/static-split/.
import { mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')
const out = join(root, '.nitro/static-split')
const staticEffect = process.env.NITRO_STATIC_EFFECT === '1'

// nitro-ui-bundler is a dependency of nitro-ui-cli, not of the app.
const cli = realpathSync(join(root, 'node_modules/nitro-ui-cli/package.json'))
const bundler = dirname(createRequire(cli).resolve('nitro-ui-bundler/package.json'))
const { splitStaticFramework } = await import(join(bundler, 'src/staticFramework.ts'))

const split: { framework: string; app: string } = await splitStaticFramework(join(root, 'src/index.ts'), {
  mode: 'production',
  platform: 'ios',
})
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'framework.js'), split.framework)
writeFileSync(join(out, 'app.js'), split.app)

/** Which package a module belongs to, from the path comment Rolldown writes before it. */
const owner = (path: string): string => {
  const installed = path.split('node_modules/').at(-1)
  if (path.startsWith('\\0')) return 'rolldown runtime'
  if (path.includes('node_modules/') && installed !== undefined) {
    const parts = installed.split('/')
    return parts[0]?.startsWith('@') ? `${parts[0]}/${parts[1]}` : (parts[0] ?? path)
  }
  if (path.includes('packages/effect-ui-nitro/playground/')) return 'effect-ui-nitro playground'
  if (path.includes('packages/effect-ui-nitro/')) return 'effect-ui-nitro'
  if (path.includes('packages/nitro-note-index/')) return 'nitro-note-index'
  return 'app'
}
const count = (code: string) => {
  const counts = new Map<string, number>()
  for (const match of code.matchAll(/^\s*\/\/ (\S+\.[cm]?[jt]sx?)$/gm)) {
    const name = owner(match[1] ?? '')
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return counts
}
const framework = count(split.framework)
const app = count(split.app)

const kb = (text: string) => `${Math.round(Buffer.byteLength(text) / 1024)} KB`
console.log(`NITRO_STATIC_EFFECT=${staticEffect ? '1' : 'off'}`)
console.log(`framework.js ${kb(split.framework)} (native code), app.js ${kb(split.app)} (bytecode)\n`)
console.log('Modules per package   framework   app')
for (const name of [...new Set([...framework.keys(), ...app.keys()])].sort()) {
  console.log(`${name.padEnd(28)}${String(framework.get(name) ?? 0).padStart(5)}${String(app.get(name) ?? 0).padStart(6)}`)
}

const mustBeNative = ['effect', '@effect/ui', 'effect-ui-nitro']
const leftOut = mustBeNative.filter(name => (app.get(name) ?? 0) > 0)
if (staticEffect && leftOut.length > 0) {
  console.log(`\nFAIL: still in app.js: ${leftOut.join(', ')}`)
  process.exitCode = 1
} else if (staticEffect) {
  console.log('\nok: effect, @effect/ui and the host are all in framework.js')
}

if (process.argv.includes('--compile')) {
  // The same compiler and flags as nitro-ui-bundler's release.ts.
  const { shermesPath } = await import(createRequire(join(bundler, 'package.json')).resolve('nitro-hermes'))
  const flags = ['-O', '-g0', '-Xes6-block-scoping', '-Xasync-generators', '-w', '-emit-c', '-exported-unit=nitro_framework']
  const started = performance.now()
  const compile = Bun.spawnSync([shermesPath, ...flags, '-o', 'framework.c', 'framework.js'], { cwd: out, stderr: 'inherit' })
  const seconds = ((performance.now() - started) / 1000).toFixed(1)
  if (compile.exitCode !== 0) {
    console.log(`FAIL: shermes exited with ${compile.exitCode}`)
    process.exitCode = 1
  } else {
    const size = (statSync(join(out, 'framework.c')).size / 1024 / 1024).toFixed(1)
    console.log(`shermes compiled framework.js to ${size} MB of C in ${seconds} s`)
  }
}
