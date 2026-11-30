// @vitest-environment happy-dom
// Every button-like control highlights the same way in every theme. Hover
// and press mix the focus token into the surface (12%, 28%), selected and
// aria-pressed rest on 20% focus. Buttons have one look: no variant or size
// rules. Focus is a 2px ring in the focus token. Disabled uses muted tokens
// and no opacity.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import stylus from 'stylus'
import { parse } from 'vue/compiler-sfc'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import BmVirtualList from '#layers/kit/components/BmVirtualList.vue'

function css(name) {
  // happy-dom changes import.meta.url, so resolve from the repo root.
  const file = resolve(process.cwd(), `layers/kit/components/${name}.vue`)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  return descriptor.styles.map(b => stylus(b.content).set('filename', file).set('paths', [dirname(file)]).render()).join('\n')
}

// Declarations of the last rule whose selector list contains selector.
function decls(text, selector) {
  const out = {}
  for (const m of text.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sels = m[1].split(',').map(s => s.trim())
    if (!sels.includes(selector)) continue
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':')
      if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim()
    }
  }
  return out
}

const mix = (pct, base, token = 'focus') => `color-mix(in srgb, var(--bm-${token}) ${pct}%, ${base})`
const SELECTED = 'color-mix(in srgb, var(--bm-focus) 20%, var(--bm-surface))'
const RING = { outline: '2px solid var(--bm-focus)', 'outline-offset': '-2px' }

const INSET = { outline: '2px solid var(--bm-focus)', 'outline-offset': '-2px', 'box-shadow': 'inset 0 0 0 3px var(--bm-surface)' }
const ALL = ['BmButton', 'BmMenuButton', 'BmTabs', 'BmCombobox', 'BmVirtualList', 'BmSplitPane', 'BmFileDrop', 'BmFileChip',
  'BmDialog', 'BmCheckbox', 'BmInput', 'BmTextarea', 'BmSelect', 'BmToast', 'BmTooltip']

function expectStates(text, cls, base, rest = base) {
  expect(decls(text, cls).background, `${cls} rest`).toBe(rest)
  expect(decls(text, `${cls}:hover:not(:disabled)`).background, `${cls} hover`).toBe(mix(12, base))
  expect(decls(text, `${cls}:active:not(:disabled)`).background, `${cls} active`).toBe(mix(28, base))
  expect(decls(text, `${cls}:focus-visible`), `${cls} focus`).toMatchObject(RING)
  const disabled = decls(text, `${cls}:disabled`)
  // Grayed out the same way in every theme (control-disabled() in kit.styl).
  expect(disabled.color, `${cls} disabled`).toBe('color-mix(in srgb, var(--bm-muted) 55%, var(--bm-surface))')
  expect(disabled.background, `${cls} disabled background`).toBe('color-mix(in srgb, var(--bm-muted) 12%, var(--bm-surface))')
  expect(disabled.opacity, `${cls} disabled opacity`).toBeUndefined()
}

describe('button states', () => {
  const button = css('BmButton')

  // The one look: what every button and tab draws, from button-look().
  const LOOK = {
    height: '2rem', 'box-sizing': 'border-box', padding: '0 0.75rem', border: '1px solid', 'border-radius': '3px',
    'font-size': '1rem', 'font-weight': '400', background: 'var(--bm-surface)', color: 'var(--bm-text)',
    'border-color': 'var(--bm-border)'
  }

  it('BmButton has one look and no variant or size rules', () => {
    expect(decls(button, '.bm-button')).toMatchObject(LOOK)
    expectStates(button, '.bm-button', 'var(--bm-surface)')
    expect(button).not.toMatch(/\.bm-button--(default|primary|danger|ghost|md)\b/)
    expect(button).not.toMatch(/var\(--bm-(accent|danger|on-accent)\)/)
    // sm changes only the height (and the width of a square icon button).
    expect(decls(button, '.bm-button--sm')).toEqual({ height: '1.75rem' })
    expect(decls(button, '.bm-button--sm.bm-button--icon-only')).toEqual({ width: '1.75rem' })
  })

  it('tabs are not buttons: text with a bar under (or beside) the selected one', () => {
    const tabs = css('BmTabs')
    expect(decls(tabs, '.bm-tabs__tab--active')).toMatchObject({ 'border-bottom-color': 'var(--bm-focus)' })
    expect(decls(tabs, '.bm-tabs--vertical .bm-tabs__tab--active')).toMatchObject({ 'border-right-color': 'var(--bm-focus)' })
    expect(decls(tabs, '.bm-tabs__tab')).toMatchObject({ border: '0' })
  })

  it('bm-compact-on-phone hides button and tab labels on phones and keeps them for screen readers', () => {
    const phone = text => {
      const m = text.match(/@media \(max-width: 699\.98px\) \{([\s\S]*)\}\s*$/)
      return m ? m[1] : ''
    }
    const b = phone(button)
    expect(decls(b, '.bm-compact-on-phone .bm-button')).toMatchObject({ width: '2rem', padding: '0' })
    expect(decls(b, '.bm-compact-on-phone .bm-button__label')).toMatchObject({ position: 'absolute', width: '1px', overflow: 'hidden' })
    const t = phone(css('BmTabs'))
    expect(decls(t, '.bm-compact-on-phone .bm-tabs__tab--icon')).toMatchObject({ width: '2rem', padding: '0' })
    expect(decls(t, '.bm-compact-on-phone .bm-tabs__tab--icon .bm-tabs__label')).toMatchObject({ position: 'absolute', width: '1px' })
    // Vertical tabs: a rail of centred icons, the 2 px selected bar on the right balanced by 2 px on the left.
    expect(decls(t, '.bm-tabs--vertical .bm-compact-on-phone .bm-tabs__tab--icon')).toMatchObject({ 'justify-content': 'center', height: '2rem', padding: '0 0 0 2px' })
    expect(decls(t, '.bm-tabs--vertical .bm-compact-on-phone.bm-tabs__list')).toMatchObject({ 'min-width': '0' })
  })

  it('BmSortHeader is bare header text, not a button look', () => {
    const t = css('BmSortHeader')
    expect(decls(t, '.bm-sort-header')).toMatchObject({ border: '0', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '0.15rem 0' })
    expect(decls(t, '.bm-sort-header:hover .bm-sort-header__label')).toMatchObject({ 'text-decoration': 'underline' })
    expect(decls(t, '.bm-sort-header:focus-visible')).toMatchObject(INSET)
  })

  it('BmSelect smallText: 0.875rem text, no height change', () => {
    const t = css('BmSelect')
    const d = decls(t, '.bm-select__box--small-text .bm-select__control')
    expect(d).toEqual({ 'font-size': '0.875rem' })
  })

  it('aria-pressed buttons rest on the pressed tint and highlight the same way', () => {
    expect(decls(button, '.bm-button--pressed')).toMatchObject({ background: SELECTED, 'border-color': 'var(--bm-focus)' })
    expect(decls(button, '.bm-button--pressed:hover:not(:disabled)').background).toBe(mix(12, SELECTED))
    expect(decls(button, '.bm-button--pressed:active:not(:disabled)').background).toBe(mix(28, SELECTED))
  })

  it('the combobox toggle uses the same hover, press and focus', () => {
    expectStates(css('BmCombobox'), '.bm-combobox__toggle', 'var(--bm-surface)', 'transparent')
  })

  it('selected tabs, menu items, combobox options and rows use the focus tint', () => {
    expect(decls(css('BmTabs'), '.bm-tabs--vertical .bm-tabs__tab--active').background).toBe(SELECTED)
    expect(decls(css('BmMenuButton'), '.bm-menu__item--active').background).toBe(SELECTED)
    expect(decls(css('BmCombobox'), '.bm-combobox__option--active').background).toBe(SELECTED)
    expect(decls(css('BmVirtualList'), '.bm-virtual-list__row--selected').background)
      .toBe('color-mix(in srgb, var(--bm-focus) 20%, var(--bm-background))')
  })

  it('no button style uses opacity or the old accent-tint hover', () => {
    for (const name of ['BmButton', 'BmTabs', 'BmMenuButton', 'BmFileDrop']) {
      const text = css(name)
      expect(text, name).not.toMatch(/button[^{]*\{[^}]*opacity/)
      expect(text, name).not.toMatch(/:(hover|active)[^{]*\{[^}]*var\(--bm-accent\) \d+%/)
    }
  })

  it('draws focus rings only on :focus-visible (or the keyboard-only list cursor)', () => {
    for (const name of ALL) {
      for (const m of css(name).matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const ring = /outline:\s*(?!none)[^;]*var\(--bm-focus\)|box-shadow:\s*inset/.test(m[2])
        if (!ring) continue
        const sel = m[1].trim()
        const ok = /:focus-visible|:focus-within|bm-virtual-list--focused/.test(sel)
        expect(ok, `${name}: ring on "${sel}"`).toBe(true)
        expect(sel, `${name}: plain :focus ring`).not.toMatch(/:focus(?![-\w])/)
      }
    }
  })

  it('draws every ring inside the control; only the native checkbox keeps it outside', () => {
    for (const name of ALL) {
      for (const m of css(name).matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        if (!/outline:\s*2px solid var\(--bm-focus\)/.test(m[2])) continue
        const want = name === 'BmCheckbox' ? '2px' : '-2px'
        expect(m[2], `${name} ${m[1].trim()}`).toContain(`outline-offset: ${want}`)
      }
    }
    expect(decls(css('BmTabs'), '.bm-tabs__tab:focus-visible')).toMatchObject(INSET)
    const list = css('BmVirtualList')
    expect(decls(list, '.bm-virtual-list:focus-visible')).toMatchObject(INSET)
    expect(decls(list, '.bm-virtual-list--focused .bm-virtual-list__row--cursor')).toMatchObject(INSET)
    expect(decls(css('BmButton'), '.bm-button:focus-visible')).toMatchObject(INSET)
    expect(decls(css('BmCombobox'), '.bm-combobox__box:focus-within')).toMatchObject(INSET)
    expect(decls(css('BmInput'), '.bm-input__control:focus-visible')).toMatchObject(INSET)
    // The splitter shows focus inside its own handle, never an outline.
    expect(decls(css('BmSplitPane'), '.bm-split-pane__sep:focus-visible')).toMatchObject({ outline: 'none' })
  })
})

describe('BmVirtualList cursor ring', () => {
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }]
  const make = () => mount(BmVirtualList, { props: { items, itemHeight: 20, label: 'List' }, attachTo: document.body })

  it('shows after keyboard use and not after a mouse click', async () => {
    const w = make()
    const list = w.find('[role="listbox"]')
    await w.findAll('[role="option"]')[1].trigger('mousedown')
    list.element.focus()
    await w.findAll('[role="option"]')[1].trigger('mouseup')
    await w.findAll('[role="option"]')[1].trigger('click')
    expect(w.classes()).not.toContain('bm-virtual-list--focused')
    list.element.blur()
    list.element.focus()
    await w.vm.$nextTick()
    expect(w.classes(), 'Tab in').toContain('bm-virtual-list--focused')
    await list.trigger('mousedown')
    expect(w.classes()).not.toContain('bm-virtual-list--focused')
    await list.trigger('keydown', { key: 'ArrowDown' })
    expect(w.classes()).toContain('bm-virtual-list--focused')
    await list.trigger('mousedown')
    expect(w.classes()).not.toContain('bm-virtual-list--focused')
    w.unmount()
  })
})

describe('compact fields and side labels', () => {
  const block = (name, sel) => decls(css(name), sel)

  it('size sm is 28 px tall', () => {
    const sm = { height: '1.75rem', 'box-sizing': 'border-box' }
    expect(block('BmInput', '.bm-input__box--sm .bm-input__control')).toMatchObject(sm)
    expect(block('BmSelect', '.bm-select__box--sm .bm-select__control')).toMatchObject(sm)
    expect(block('BmCombobox', '.bm-combobox__box--sm')).toMatchObject({ ...sm, 'min-height': '1.75rem' })
    expect(block('BmButton', '.bm-button--sm')).toMatchObject({ height: '1.75rem' })
    expect(block('BmTextarea', '.bm-textarea__control--sm')).toMatchObject({ 'min-height': '1.75rem' })
    // field-box() sets min-height 2rem; every sm field must lower it too.
    expect(block('BmInput', '.bm-input__box--sm .bm-input__control')['min-height']).toBe('1.75rem')
    expect(block('BmSelect', '.bm-select__box--sm .bm-select__control')['min-height']).toBe('1.75rem')
  })

  it('every single-line control of a size has the same border-box height', () => {
    const md = { height: '2rem', 'box-sizing': 'border-box' }
    expect(block('BmButton', '.bm-button')).toMatchObject(md)
    expect(block('BmInput', '.bm-input__control')).toMatchObject(md)
    expect(block('BmSelect', '.bm-select__control')).toMatchObject(md)
    expect(block('BmCombobox', '.bm-combobox__box')).toMatchObject(md)
    expect(block('BmCheckbox', '.bm-checkbox__row')).toMatchObject(md)
    // Icon-only buttons are squares of the same height.
    expect(block('BmButton', '.bm-button--icon-only')).toEqual({ width: '2rem', padding: '0' })
  })

  it('side labels take their width from --bm-label-width', () => {
    const file = resolve(process.cwd(), 'layers/kit/lib/KitField.vue')
    const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
    const text = stylus(descriptor.styles[0].content).set('filename', file).set('paths', [dirname(file)]).render()
    expect(decls(text, '.bm-field--side')).toMatchObject({
      display: 'grid', 'grid-template-columns': 'var(--bm-label-width, 8rem) minmax(0, 1fr)'
    })
  })
})

describe('absolutely positioned parts stay inside their widget', () => {
  const fieldCss = () => {
    const file = resolve(process.cwd(), 'layers/kit/lib/KitField.vue')
    const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
    return stylus(descriptor.styles[0].content).set('filename', file).set('paths', [dirname(file)]).render()
  }

  it('the field wrapper is the containing block for the hidden label', () => {
    const text = fieldCss()
    expect(decls(text, '.bm-field')).toMatchObject({ position: 'relative' })
    expect(decls(text, '.bm-field__label--hidden')).toMatchObject({ position: 'absolute' })
  })

  it('select arrows, badge labels and menu markers have a positioned parent', () => {
    expect(decls(css('BmSelect'), '.bm-select__box')).toMatchObject({ position: 'relative' })
    expect(decls(css('BmSelect'), '.bm-select__chevron')).toMatchObject({ position: 'absolute' })
    expect(decls(css('BmInput'), '.bm-input__box')).toMatchObject({ position: 'relative' })
    expect(decls(css('BmBadge'), '.bm-badge')).toMatchObject({ position: 'relative' })
    expect(decls(css('BmMenuButton'), '.bm-menu__item')).toMatchObject({ position: 'relative' })
  })
})
