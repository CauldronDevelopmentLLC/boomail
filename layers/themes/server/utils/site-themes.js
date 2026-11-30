// Site themes: *.json theme files in a directory (default /etc/boomail/themes),
// loaded once at startup by server/plugins/site-themes.js. Each file is
// checked against the theme schema and run through the contrast check, and
// every change is logged. A bad file is skipped and logged; it never stops
// the server.

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as s from '#shared/schema.js'
import { theme as themeSchema } from '#shared/theme-tokens.js'
import { resolveTheme, describeChange } from '../../lib/contrast.js'

export const DEFAULT_SITE_THEMES_DIR = '/etc/boomail/themes'
const RESERVED = new Set(['system'])
const MAX_BYTES = 64 * 1024

// Returns { themes: [theme file], errors: [{ file, message }] }.
export async function loadSiteThemes(dir = DEFAULT_SITE_THEMES_DIR, { log = console } = {}) {
  const themes = [], errors = []
  const fail = (file, message) => {
    errors.push({ file, message })
    log.warn?.(`site theme ${file} skipped: ${message}`)
  }
  let names
  try {
    names = (await readdir(dir)).filter(n => n.endsWith('.json')).sort()
  } catch (e) {
    if (e.code !== 'ENOENT') fail(dir, e.message)
    return { themes, errors }
  }
  const seen = new Set()
  for (const name of names) {
    const file = join(dir, name)
    let data
    try {
      const text = await readFile(file, 'utf8')
      if (text.length > MAX_BYTES) { fail(file, 'The file is larger than 64 KB.'); continue }
      data = JSON.parse(text)
    } catch (e) {
      fail(file, e.message)
      continue
    }
    const r = s.check(themeSchema, data)
    if (!r.ok) { fail(file, r.errors.map(x => `${x.path || '(root)'} ${x.message}`).join('; ')); continue }
    if (RESERVED.has(r.value.id)) { fail(file, `The id "${r.value.id}" is reserved.`); continue }
    if (seen.has(r.value.id)) { fail(file, `Another file already uses the id "${r.value.id}".`); continue }
    seen.add(r.value.id)
    for (const c of resolveTheme(r.value).changes) log.info?.(describeChange(r.value.id, c))
    themes.push(r.value)
  }
  return { themes, errors }
}

let loading = Promise.resolve({ themes: [], errors: [] })

// Starts (or restarts) the load. Called once at startup.
export function initSiteThemes(dir, opts) {
  loading = loadSiteThemes(dir || DEFAULT_SITE_THEMES_DIR, opts)
  return loading
}

// The site themes, once loaded. For the themes route.
export async function getSiteThemes() {
  return (await loading).themes
}
