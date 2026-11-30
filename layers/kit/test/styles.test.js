// Kit styles compile and take every color from theme tokens.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import stylus from 'stylus'
import { parse } from 'vue/compiler-sfc'
import { describe, expect, it } from 'vitest'
import { TOKEN_NAMES, cssVar } from '#shared/theme-tokens.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ALLOWED = new Set(TOKEN_NAMES.map(cssVar))

function vueFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(d => {
    const p = join(dir, d.name)
    if (d.isDirectory()) return d.name === 'test' || d.name === 'node_modules' ? [] : vueFiles(p)
    return p.endsWith('.vue') ? [p] : []
  })
}

const files = vueFiles(ROOT)

describe('kit styles', () => {
  it('finds the kit components', () => {
    expect(files.length).toBeGreaterThanOrEqual(21)
  })

  for (const file of files) {
    it(file.slice(ROOT.length), () => {
      const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
      expect(descriptor.styles.length).toBeGreaterThan(0)
      for (const block of descriptor.styles) {
        expect(block.lang).toBe('stylus')
        expect(block.scoped).toBe(true)
        const css = stylus(block.content).set('filename', file).set('paths', [dirname(file)]).render()
        const vars = [...css.matchAll(/var\((--bm-[a-z0-9-]+)\)/g)].map(m => m[1])
        for (const v of vars) expect(ALLOWED.has(v), `${v} is not a theme token`).toBe(true)
        expect(css.match(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi), 'raw colors').toBeNull()
        const named = css.match(/:\s*[^;{}]*\b(white|black|red|green|blue|gray|grey|silver|yellow|orange)\b/gi)
        expect(named, 'named colors').toBeNull()
      }
    })
  }
})
