// The pane's messages: every key the pane uses exists, every language has
// the same keys and placeholders, keys are ai.pane.*.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STOP_REASONS } from '#shared/api/ai.js'
import { EFFORTS } from '#shared/ai-site.js'
import { DRAFT_MODES, JOB_SCOPES, JOB_DETAILS } from '#shared/ai-tools.js'
import { PANE_MESSAGES } from '../../lib/pane/register.js'

const en = PANE_MESSAGES.en
const placeholders = t => [...new Set(String(t).match(/\{\w+\}/g) || [])].sort().join()
const here = dirname(fileURLToPath(import.meta.url))
const LAYER = join(here, '..', '..')

function sources(dir) {
  const out = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...sources(p))
    else if (/\.(vue|js)$/.test(e.name)) out.push(readFileSync(p, 'utf8'))
  }
  return out.join('\n')
}

describe('pane messages', () => {
  it('every key starts with pane.', () => {
    expect(Object.keys(en).every(k => k.startsWith('pane.'))).toBe(true)
  })

  for (const [lang, msgs] of Object.entries(PANE_MESSAGES)) {
    it(`${lang} has the English keys and placeholders`, () => {
      const missing = Object.keys(en).filter(k => !msgs[k])
      const extra = Object.keys(msgs).filter(k => !(k in en))
      const bad = Object.keys(en).filter(k => msgs[k] && placeholders(msgs[k]) !== placeholders(en[k]))
      expect({ missing, extra, bad }).toEqual({ missing: [], extra: [], bad: [] })
    })
  }

  it('has a text for every stop reason, effort, draft mode, job scope and detail', () => {
    const keys = [
      ...STOP_REASONS.map(r => `pane.stopped.${r}`),
      ...EFFORTS.map(e => `pane.effort.${e}`),
      ...DRAFT_MODES.map(m => `pane.draft.${m}`),
      ...JOB_SCOPES.map(s => `pane.job.scope.${s}`),
      ...JOB_DETAILS.map(d => `pane.job.detail.${d}`),
      ...['list', 'message', 'compose', 'search', 'other'].flatMap(v => [1, 2, 3].map(n => `pane.hint.${v}.${n}`))
    ]
    expect(keys.filter(k => !(k in en))).toEqual([])
  })

  it('every literal ai.pane.* key in the components exists', () => {
    const code = [sources(join(LAYER, 'components', 'pane')), sources(join(LAYER, 'components', 'proposals')), sources(join(LAYER, 'lib', 'pane'))].join('\n')
    const used = [...new Set([...code.matchAll(/'ai\.(pane\.[\w.]+[\w])'/g)].map(m => m[1]))]
    expect(used.length).toBeGreaterThan(40)
    expect(used.filter(k => !(k in en))).toEqual([])
  })
})
