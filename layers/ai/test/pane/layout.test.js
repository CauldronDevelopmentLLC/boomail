// The pane content fits a 320 px wide phone (core's bottom sheet or drawer
// holds it): no fixed width, min-width or flex-basis over 320 px in the
// pane's styles, rows wrap, and long words break.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import stylus from 'stylus'

const here = dirname(fileURLToPath(import.meta.url))
const DIRS = ['pane', 'proposals'].map(d => join(here, '..', '..', 'components', d))
const PHONE = 320
const REM = 16

const files = DIRS.flatMap(d => readdirSync(d).filter(f => f.endsWith('.vue')).map(f => ({ name: f, src: readFileSync(join(d, f), 'utf8') })))

function css(src) {
  const m = src.match(/<style lang="stylus" scoped>([\s\S]*?)<\/style>/)
  return m ? stylus(m[1]).render() : ''
}

const px = v => {
  const m = /^(-?[\d.]+)(px|rem|em)$/.exec(v.trim())
  if (!m) return 0
  return m[2] === 'px' ? Number(m[1]) : Number(m[1]) * REM
}

describe('phone layout (320 px)', () => {
  it('finds the pane components', () => {
    expect(files.map(f => f.name)).toEqual(expect.arrayContaining(['AiPane.vue', 'AiPaneHeader.vue', 'AiPaneFooter.vue', 'AiProposalMoves.vue']))
  })

  for (const f of files) {
    it(`${f.name}: no box wider than ${PHONE} px`, () => {
      const out = css(f.src)
      const wide = []
      for (const m of out.matchAll(/(^|[;{\s])(width|min-width|flex-basis):\s*([^;}]+)/g)) {
        if (px(m[3]) > PHONE) wide.push(`${m[2]}: ${m[3]}`)
      }
      for (const m of out.matchAll(/flex:\s*[\d.]+\s+[\d.]+\s+([\d.]+(px|rem))/g)) {
        if (px(m[1]) > PHONE) wide.push(`flex basis ${m[1]}`)
      }
      for (const m of out.matchAll(/grid-template-columns:\s*([^;}]+)/g)) {
        for (const v of m[1].split(/[\s,()]+/)) if (px(v) > PHONE) wide.push(`grid column ${v}`)
      }
      expect(wide).toEqual([])
    })
  }

  it('the pane breaks long words and its rows wrap', () => {
    const pane = css(files.find(f => f.name === 'AiPane.vue').src)
    expect(pane).toMatch(/overflow-wrap:\s*anywhere/)
    expect(pane).toMatch(/min-width:\s*0/)
    for (const name of ['AiPaneHeader.vue', 'AiPaneFooter.vue', 'AiCard.vue']) {
      expect(css(files.find(f => f.name === name).src), name).toMatch(/flex-wrap:\s*wrap/)
    }
  })
})
