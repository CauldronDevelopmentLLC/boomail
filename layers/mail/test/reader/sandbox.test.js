// The reader iframe must never get allow-scripts (plan #spec-deps "HTML
// cleaner"). This test fails if "allow-scripts" appears in any app source
// file outside comments, in any layer.

import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const SKIP = new Set(['node_modules', '.nuxt', '.output', 'test', 'tests'])

function files(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) files(p, out)
    else if (/\.(vue|js|mjs|html)$/.test(name) && !/\.test\.js$/.test(name)) out.push(p)
  }
  return out
}

// Drops // and /* */ comments, Pug //- comments and HTML comments.
const uncomment = src => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/(^|[^:'"\\])\/\/.*$/gm, '$1')

describe('reader sandbox', () => {
  it('no app source file grants allow-scripts', () => {
    const bad = files(join(ROOT, 'layers'))
      .filter(f => /allow-scripts/i.test(uncomment(readFileSync(f, 'utf8'))))
      .map(f => relative(ROOT, f))
    expect(bad).toEqual([])
  })

  it('the reader body iframe has the expected sandbox', () => {
    const src = readFileSync(join(ROOT, 'layers/mail/components/reader/ReaderBody.vue'), 'utf8')
    const sandboxes = [...src.matchAll(/sandbox="([^"]*)"/g)].map(m => m[1])
    expect(sandboxes.length).toBeGreaterThan(0)
    for (const s of sandboxes) expect(s).toBe('allow-same-origin allow-popups allow-popups-to-escape-sandbox')
    expect(src).not.toMatch(/:sandbox=/)
  })
})
