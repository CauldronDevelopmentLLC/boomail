// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { cssVar } from '#shared/theme-tokens.js'
import { createThemeStore } from '../stores/themes.js'
import { setupThemes, wantedTheme } from '../lib/setup.js'
import { STYLE_ID } from '../lib/css.js'
import { BUILTIN_THEMES } from '../themes/index.js'

const quiet = { info() {} }
const boo2 = BUILTIN_THEMES.find(t => t.id === 'boo2')
const style = () => document.getElementById(STYLE_ID)?.textContent || ''

describe('theme store', () => {
  it('lists System first, then the built-in themes', () => {
    const st = createThemeStore({ log: quiet, doc: document })
    expect(st.list().map(t => t.id)).toEqual(['system', 'light', 'dark', 'slashdot', 'boo2', 'dompie', 'black-bean-burrito'])
  })

  it('uses System for an unknown id', () => {
    const st = createThemeStore({ log: quiet, doc: document })
    expect(st.select('methodical')).toBe('system')
    expect(document.documentElement.dataset.bmTheme).toBe('system')
    expect(style()).toContain('@media (prefers-color-scheme: dark)')
    expect(style()).toContain(`${cssVar('titleBar')}:#edf1f4`)
  })

  it('writes every token as a CSS custom property', () => {
    const st = createThemeStore({ log: quiet, doc: document })
    st.select('boo2')
    const css = style()
    expect(css).toMatch(/^:root\{color-scheme:light;/)
    expect(css).toContain('--bm-title-bar:#e56f7f;')
    expect(css).toContain('--bm-no-select-folder:#ffdd11;')
    expect(css).toContain('--bm-on-title-bar:')
    expect(css).not.toContain('@media')
    st.select('black-bean-burrito')
    expect(style()).toMatch(/^:root\{color-scheme:dark;/)
  })

  it('lets a site theme override a built-in id and waits for a site theme that is not loaded yet', () => {
    const logged = []
    const st = createThemeStore({ log: { info: m => logged.push(m) }, doc: document })
    expect(st.select('boo')).toBe('system')
    st.setSite([{ ...boo2, id: 'boo', name: 'Boo' }, { ...boo2, id: 'dompie', name: 'Our Dompie' }])
    expect(st.state.current).toBe('boo')
    expect(st.list().find(t => t.id === 'dompie').name).toBe('Our Dompie')
    expect(st.list().filter(t => t.id === 'dompie')).toHaveLength(1)
    expect(logged.some(m => m.startsWith('theme boo: specialFolder'))).toBe(true)
  })
})

describe('plugin setup', () => {
  it('registers the panel, adds messages and follows the prefs', async () => {
    const stubs = createPluginStubs({ reactive, prefs: { display: { theme: 'dompie' } } })
    const st = createThemeStore({ log: quiet, doc: document })
    const stop = setupThemes(stubs.globals, st)
    expect(stubs.$registry.optionsPanels.map(p => p.id)).toEqual(['theme'])
    expect(stubs.$t('themes.panel')).toBe('Theme')
    expect(wantedTheme(stubs.globals)).toBe('dompie')
    expect(st.state.current).toBe('dompie')
    await stubs.$prefs.set('display', { ...stubs.$prefs.get('display'), theme: 'slashdot' })
    await Promise.resolve()
    expect(st.state.current).toBe('slashdot')
    stop()
  })

  it('loads site themes from themes.list after login', async () => {
    const st = createThemeStore({ log: quiet, doc: document })
    const stubs = createPluginStubs({
      reactive, prefs: { display: { theme: 'boo' } },
      api: { 'themes.list': () => ({ themes: [{ ...boo2, id: 'boo', name: 'Boo' }] }) }
    })
    stubs.$session.loggedIn = false
    const stop = setupThemes(stubs.globals, st)
    expect(st.state.current).toBe('system')
    expect(stubs.calls).toEqual([])
    stubs.$session.loggedIn = true
    await new Promise(r => setTimeout(r, 0))
    expect(stubs.calls.map(c => c.id)).toEqual(['themes.list'])
    expect(st.state.current).toBe('boo')
    stop()
  })
})
