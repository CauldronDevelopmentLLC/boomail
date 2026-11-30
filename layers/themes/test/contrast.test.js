import { describe, it, expect } from 'vitest'
import { TOKEN_NAMES } from '#shared/theme-tokens.js'
import { contrastRatio, mix, luminance, normalizeHex } from '../lib/color.js'
import { resolveTheme, fixContrast, CONTRAST_PAIRS, NON_TEXT_PAIRS, CONTROL_TOKENS, MIN_CONTRAST, MIN_NON_TEXT, describeChange } from '../lib/contrast.js'
import { BUILTIN_THEMES } from '../themes/index.js'

const byId = Object.fromEntries(BUILTIN_THEMES.map(t => [t.id, t]))

describe('color math', () => {
  it('computes WCAG contrast', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#fff', '#fff')).toBe(1)
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2)
    expect(luminance('#ffffff')).toBe(1)
  })
  it('mixes and normalizes', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(normalizeHex('#ABC')).toBe('#aabbcc')
  })
})

describe('contrast check', () => {
  it('leaves passing colors alone', () => {
    expect(fixContrast('#000000', ['#ffffff'])).toBe('#000000')
  })

  it('moves a faint color the shorter way until it passes', () => {
    const fixed = fixContrast('#e56f7f', ['#5e3819'])
    expect(contrastRatio(fixed, '#5e3819')).toBeGreaterThanOrEqual(MIN_CONTRAST)
    expect(luminance(fixed)).toBeGreaterThan(luminance('#e56f7f')) // lighter, as in the mockup
  })

  it('fixes Boo 2 special folders over the brown pane and reports it', () => {
    const r = resolveTheme(byId.boo2)
    const c = r.changes.find(x => x.token === 'specialFolder')
    expect(c).toMatchObject({ from: '#e56f7f', against: 'folderPane', derived: false })
    expect(c.before).toBeLessThan(MIN_CONTRAST)
    expect(c.after).toBeGreaterThanOrEqual(MIN_CONTRAST)
    expect(r.colors.specialFolder).toBe(c.to)
    expect(describeChange('boo2', c)).toMatch(/^theme boo2: specialFolder #e56f7f -> #[0-9a-f]{6} \(.+:1 -> .+:1 on folderPane\)$/)
  })

  it('lightens Slashdot folder text on the teal pane', () => {
    const r = resolveTheme(byId.slashdot)
    expect(luminance(r.colors.folderText)).toBeGreaterThan(luminance('#000000'))
  })

  it('needs no change for Light and Dark', () => {
    expect(resolveTheme(byId.light).changes).toEqual([])
    expect(resolveTheme(byId.dark).changes).toEqual([])
  })

  it('makes every pair pass in every built-in theme and fills every token', () => {
    for (const t of BUILTIN_THEMES) {
      const r = resolveTheme(t)
      expect(Object.keys(r.colors).sort(), t.id).toEqual([...TOKEN_NAMES].sort())
      for (const [fg, bgs] of CONTRAST_PAIRS) {
        for (const bg of bgs) {
          expect(contrastRatio(r.colors[fg], r.colors[bg]), `${t.id} ${fg} on ${bg}`).toBeGreaterThanOrEqual(MIN_CONTRAST)
        }
      }
    }
  })

  it('never changes backgrounds or the theme file', () => {
    const before = JSON.stringify(byId.dompie)
    const r = resolveTheme(byId.dompie)
    expect(JSON.stringify(byId.dompie)).toBe(before)
    for (const k of ['background', 'folderPane', 'altRow', 'titleBar', 'accent', 'listHeader']) {
      expect(r.colors[k]).toBe(byId.dompie.colors[k])
    }
  })
})

// The kit draws control states from these tokens (layers/kit BmButton,
// BmMenuButton, BmVirtualList, BmTabs). Mixes here copy its color-mix() calls.
describe('control states', () => {
  it('every built-in theme sets every control token itself', () => {
    for (const t of BUILTIN_THEMES) {
      for (const k of CONTROL_TOKENS) expect(t.colors[k], `${t.id} ${k}`).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/)
    }
  })

  it('needs no contrast change on any control token', () => {
    for (const t of BUILTIN_THEMES) {
      expect(resolveTheme(t).changes.filter(c => CONTROL_TOKENS.includes(c.token)), t.id).toEqual([])
    }
  })

  it('keeps button text readable at rest, on hover and when pressed', () => {
    for (const t of BUILTIN_THEMES) {
      const c = resolveTheme(t).colors
      for (const bg of ['accent', 'danger']) {
        const rest = c[bg]
        const hover = mix(c[bg], c.text, 0.15) // tint(bg, 85%, text)
        for (const [state, color] of [['rest', rest], ['hover', hover]]) {
          expect(contrastRatio(c.onAccent, color), `${t.id} ${bg} ${state}`).toBeGreaterThanOrEqual(MIN_CONTRAST)
        }
      }
      for (const bg of ['surface', 'background']) {
        for (const pct of [0.1, 0.18, 0.2, 0.22]) {
          expect(contrastRatio(c.text, mix(c[bg], c.accent, pct)), `${t.id} text on ${pct} accent tint`).toBeGreaterThanOrEqual(MIN_CONTRAST)
        }
      }
    }
  })

  it('shows the focus ring in every theme', () => {
    for (const t of BUILTIN_THEMES) {
      const c = resolveTheme(t).colors
      for (const [fg, bgs] of NON_TEXT_PAIRS) {
        for (const bg of bgs) expect(contrastRatio(c[fg], c[bg]), `${t.id} ${fg} on ${bg}`).toBeGreaterThanOrEqual(MIN_NON_TEXT)
      }
    }
  })
})
