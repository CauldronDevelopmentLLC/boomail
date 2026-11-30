// The AI site file and the AI part of the session summary (phase 4).
//
// getAiSite() -> the checked /etc/boomail/ai.json (config aiSiteFile), with
//   defaults filled in (shared/ai-site.js), or SITE_OFF ({ enabled: false })
//   when the file is missing, not JSON or fails checkSite(). Read once per
//   path and kept; a bad file is logged once. Server code of the ai layer
//   imports it from #layers/core/server/lib/ai.js.
// aiSummary(user, doc) -> { site, enabled } for GET /api/session:
//   site     the site file turns AI on (Options › AI shows)
//   enabled  site, and prefs ai.enabled, and a key saved (the pane shows)
// aiEnabled(user) -> the same enabled, reading the prefs itself.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { checkSite, SITE_OFF } from '#shared/ai-site.js'
import { getConfig } from './config.js'
import { getCore } from './core.js'
import { hasAiKey } from './ai-store.js'

const cache = new Map() // resolved path -> site value

export function loadAiSite(path, log = console.error) {
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') log(`boomail: cannot read ${path} (${err.code || 'error'}); AI is off`)
    return { ...SITE_OFF }
  }
  let doc
  try {
    doc = JSON.parse(raw)
  } catch {
    log(`boomail: ${path} is not JSON; AI is off`)
    return { ...SITE_OFF }
  }
  const r = checkSite(doc)
  if (!r.ok) {
    log(`boomail: ${path} is not valid (${r.errors.map(e => `${e.path || '(root)'} ${e.message}`).join('; ')}); AI is off`)
    return { ...SITE_OFF }
  }
  return r.value
}

export function getAiSite(config = getConfig()) {
  const path = resolve(config.aiSiteFile || '/etc/boomail/ai.json')
  if (!cache.has(path)) cache.set(path, Object.freeze(loadAiSite(path)))
  return structuredClone(cache.get(path))
}

export function aiSummary(user, doc, config = getConfig()) {
  const site = getAiSite(config).enabled === true
  const enabled = site && doc?.ai?.enabled === true && hasAiKey(config.dataDir, user)
  return { site, enabled }
}

export function aiEnabled(user, config = getConfig()) {
  return aiSummary(user, getCore().prefs.read(user), config).enabled
}

// Tests, and a reload after the file changed.
export function resetAiSite() {
  cache.clear()
}
