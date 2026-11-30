// Turns a SquirrelMail theme (a PHP file that sets $color[0] to $color[16])
// into a boomail theme file. The PHP is read as text and never run.
// Colors a theme leaves out get SquirrelMail's own defaults
// (include/load_prefs.php and functions/mime.php), so the result matches what
// SquirrelMail showed.

import { THEME_TOKENS } from '#shared/theme-tokens.js'
import { normalizeHex } from './color.js'

export const SQUIRRELMAIL_DEFAULTS = Object.freeze({
  0: '#dcdcdc', 1: '#800000', 2: '#cc0000', 3: '#a0b8c8', 4: '#ffffff', 5: '#ffffcc', 6: '#000000',
  7: '#0000cc', 8: '#000000', 9: '#ababab', 10: '#666666', 11: '#770000', 12: '#ededed',
  13: '#800000', 14: '#ff0000', 15: '#002266', 16: '#ff9933'
})

// SquirrelMail theme file -> boomail theme id.
export const SQUIRRELMAIL_THEME_IDS = Object.freeze({
  'slashdot_theme.php': 'slashdot',
  'boo2.php': 'boo2',
  'dompie_theme.php': 'dompie',
  'black_bean_burrito_theme.php': 'black-bean-burrito'
})

// Returns { n: '#rrggbb' } for each $color[n] = '#...' line. Comments are skipped.
export function parseSquirrelMailColors(php) {
  const text = String(php).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/#(?![0-9a-f]{3,8}\b).*$/gim, '')
  const out = {}
  const re = /\$color\s*\[\s*(\d+)\s*\]\s*=\s*(['"])\s*(#[0-9a-f]{3}(?:[0-9a-f]{3})?)\s*\2\s*;/gi
  for (const m of text.matchAll(re)) out[Number(m[1])] = normalizeHex(m[3])
  return out
}

// meta: { id, name, base, source }. Returns a theme file object.
export function squirrelMailToTheme(php, meta) {
  const set = parseSquirrelMailColors(php)
  const color = n => set[n] ?? SQUIRRELMAIL_DEFAULTS[n]
  const colors = {}
  for (const [token, n] of Object.entries(THEME_TOKENS)) colors[token] = color(n)
  const out = { id: meta.id, name: meta.name, base: meta.base || 'light' }
  if (meta.source) out.source = meta.source
  out.colors = colors
  return out
}
