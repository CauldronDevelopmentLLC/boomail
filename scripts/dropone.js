// The drop-one build (plan #spec-modules): for each feature layer, build the
// app without it. Every build must pass. COORDINATOR ONLY: it runs nuxt build.
//   node scripts/dropone.js [layer ...]     default: every feature layer
// Nuxt adds every directory in layers/ on its own, so each build runs in a
// temporary copy of the repo without that layer. node_modules is linked.

import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { ROOT } from './files.js'

export const FEATURES = ['mail', 'compose', 'folders', 'search', 'filters', 'notify', 'options', 'password', 'ai']
const SKIP = new Set(['node_modules', '.git', '.nuxt', '.output', '.data', 'coverage', 'test-results', 'playwright-report'])

function copyWithout(layer) {
  const dir = mkdtempSync(join(tmpdir(), `boomail-dropone-${layer}-`))
  cpSync(ROOT, dir, {
    recursive: true,
    filter: src => {
      const rel = relative(ROOT, src)
      if (!rel) return true
      const top = rel.split(sep)[0]
      if (SKIP.has(top) || top.startsWith('.nuxt-') || top.startsWith('.output-')) return false
      return rel !== join('layers', layer)
    }
  })
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir')
  return dir
}

function main() {
  const layers = process.argv.slice(2).length ? process.argv.slice(2) : FEATURES
  const results = []
  for (const layer of layers) {
    if (!FEATURES.includes(layer)) {
      console.error(`dropone: ${layer} is not a feature layer.`)
      process.exit(2)
    }
    const dir = copyWithout(layer)
    console.log(`dropone: building without ${layer} in ${dir}`)
    const r = spawnSync(join(ROOT, 'node_modules/.bin/nuxt'), ['build'], {
      cwd: dir, stdio: 'inherit',
      env: { ...process.env, BOOMAIL_DROP: layer, BOOMAIL_BACKEND: 'fake', NUXT_TELEMETRY_DISABLED: '1' }
    })
    results.push([layer, r.status === 0])
    if (r.status === 0) rmSync(dir, { recursive: true, force: true })
    else console.error(`dropone: build without ${layer} failed. The copy is kept in ${dir}.`)
  }
  for (const [layer, ok] of results) console.log(`dropone: without ${layer}: ${ok ? 'OK' : 'FAILED'}`)
  if (results.some(([, ok]) => !ok)) process.exit(1)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
