// The kit sets the app's base font through a global stylesheet.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import stylus from 'stylus'
import { describe, expect, it } from 'vitest'
import config from '#layers/kit/nuxt.config.js'

const BASE = fileURLToPath(new URL('../styles/base.styl', import.meta.url))

describe('kit base styles', () => {
  it('nuxt.config loads styles/base.styl', () => {
    expect(config.css).toContain(BASE)
  })

  it('sets a system font on html and body and a monospace font on code', () => {
    const css = stylus(readFileSync(BASE, 'utf8')).set('filename', BASE).render()
    expect(css).toMatch(/html,\s*body\s*{\s*margin: 0;\s*padding: 0;\s*font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;/)
    expect(css).toMatch(/pre\s*{\s*font-family: ui-monospace, [^;]*monospace;/)
    expect(css).not.toMatch(/color|background/)
  })
})
