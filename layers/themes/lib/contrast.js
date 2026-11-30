// Fills in the neutral tokens and runs the contrast check (plan #spec-themes).
// Each text color must reach 4.5:1 on every background it is drawn on. When
// it does not, the text color moves toward black or white, whichever needs
// the smaller step, until it passes. Every change is returned so the caller
// can log it.

import { THEME_TOKENS, NEUTRAL_TOKENS } from '#shared/theme-tokens.js'
import { contrastRatio, mix, normalizeHex, withAlpha } from './color.js'

export const MIN_CONTRAST = 4.5
// Focus rings and other non-text marks (WCAG 1.4.11).
export const MIN_NON_TEXT = 3

// [text token, background tokens it is drawn on]
export const CONTRAST_PAIRS = Object.freeze([
  ['text', ['background', 'altRow', 'listHeader']],
  ['link', ['background', 'altRow']],
  ['error', ['background']],
  ['quote1', ['background']],
  ['quote2', ['background']],
  ['folderText', ['folderPane']],
  ['specialFolder', ['folderPane']],
  ['noSelectFolder', ['folderPane']],
  ['muted', ['background', 'surface']],
  ['onAccent', ['accent', 'danger']], // primary and danger buttons, selection
  ['onTitleBar', ['titleBar']]
])

// [mark token, backgrounds], checked at MIN_NON_TEXT.
export const NON_TEXT_PAIRS = Object.freeze([
  ['focus', ['background', 'surface']]
])

// Every theme file sets these, so control states (hover, pressed, focus,
// selection, primary and danger buttons) look alike in every theme instead
// of falling back to derived colors.
export const CONTROL_TOKENS = Object.freeze(['surface', 'border', 'muted', 'focus', 'onAccent', 'onTitleBar', 'danger', 'success', 'shadow'])

// How each neutral token is made from its base token (NEUTRAL_TOKENS).
const DERIVE = {
  surface: c => c.background,
  border: c => mix(c.text, c.background, 0.8),
  muted: c => mix(c.text, c.background, 0.35),
  focus: c => c.accent,
  onAccent: c => c.background,
  onTitleBar: c => c.background,
  danger: c => c.error,
  success: c => c.accent,
  shadow: c => withAlpha(c.text, 0.2)
}

const STEP = 0.01

function minRatio(fg, bgs) {
  return Math.min(...bgs.map(bg => contrastRatio(fg, bg)))
}

// The smallest move of fg toward black or white that passes on every bg.
export function fixContrast(fg, bgs, min = MIN_CONTRAST) {
  if (minRatio(fg, bgs) >= min) return fg
  let best = null
  for (const target of ['#000000', '#ffffff']) {
    for (let t = STEP; t <= 1 + 1e-9; t += STEP) {
      const c = mix(fg, target, Math.min(t, 1))
      if (minRatio(c, bgs) >= min) {
        if (!best || t < best.t) best = { t, c }
        break
      }
    }
  }
  if (best) return best.c
  // Nothing passes on all backgrounds: take the end that does best.
  return minRatio('#000000', bgs) >= minRatio('#ffffff', bgs) ? '#000000' : '#ffffff'
}

// theme: a theme file (shared/theme-tokens.js). Returns
// { id, name, base, colors, changes } where colors has every token in
// TOKEN_NAMES and changes is
// [{ token, from, to, against, before, after, derived }].
export function resolveTheme(theme, { min = MIN_CONTRAST } = {}) {
  const colors = {}
  for (const k of Object.keys(THEME_TOKENS)) colors[k] = normalizeHex(theme.colors[k])
  const given = new Set(Object.keys(theme.colors).filter(k => theme.colors[k] !== undefined))
  const changes = []

  const check = ([fg, bgs], need = min) => {
    const from = colors[fg]
    const to = fixContrast(from, bgs.map(b => colors[b]), need)
    if (to === from) return
    colors[fg] = to
    const against = bgs.reduce((w, b) => contrastRatio(from, colors[b]) < contrastRatio(from, colors[w]) ? b : w)
    changes.push({
      token: fg, from, to, against,
      before: round(contrastRatio(from, colors[against])),
      after: round(minRatio(to, bgs.map(b => colors[b]))),
      derived: !given.has(fg)
    })
  }

  const isBase = ([fg]) => fg in THEME_TOKENS
  // Base text tokens first, so neutrals derive from the fixed colors.
  CONTRAST_PAIRS.filter(isBase).forEach(p => check(p))
  for (const k of Object.keys(NEUTRAL_TOKENS)) {
    colors[k] = given.has(k) ? normalizeHex(theme.colors[k]) : normalizeHex(DERIVE[k](colors))
  }
  CONTRAST_PAIRS.filter(p => !isBase(p)).forEach(p => check(p))
  NON_TEXT_PAIRS.forEach(p => check(p, Math.min(min, MIN_NON_TEXT)))

  return { id: theme.id, name: theme.name, base: theme.base, colors, changes }
}

const round = n => Math.round(n * 100) / 100

// One log line per change.
export function describeChange(themeId, c) {
  return `theme ${themeId}: ${c.token} ${c.from} -> ${c.to} (${c.before}:1 -> ${c.after}:1 on ${c.against})`
}
