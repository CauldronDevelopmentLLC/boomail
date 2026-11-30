// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, h } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { WIDGETS } from '#shared/kit-api.js'
import ThemePicker from '../components/ThemePicker.vue'
import { themePanel } from '../registration.js'
import { REGISTRIES } from '#shared/registries.js'
import * as s from '#shared/schema.js'
import messages from '../messages.js'

// Kit stub built from the kit contract, until track K lands.
const BmButton = {
  name: 'BmButton',
  props: Object.keys(WIDGETS.BmButton.props),
  emits: ['click'],
  render() {
    return h('button', { 'data-icon': this.icon, 'aria-pressed': String(this.pressed), onClick: e => this.$emit('click', e) }, this.label)
  }
}

function setup(theme = 'boo2') {
  const msgs = Object.fromEntries(Object.entries(messages).map(([k, v]) => [`themes.${k}`, v]))
  const stubs = createPluginStubs({ reactive, prefs: { display: { theme } }, messages: msgs })
  const w = mount(ThemePicker, { global: { mocks: stubs.globals, stubs: { BmButton } } })
  return { w, stubs }
}

describe('ThemePicker', () => {
  it('is a valid options panel entry', () => {
    expect(s.check(REGISTRIES.optionsPanel, themePanel).errors).toEqual([])
  })

  it('shows a card with a preview for each theme and marks the one in use', () => {
    const { w } = setup('boo2')
    const cards = w.findAll('li.card')
    expect(cards.map(c => c.attributes('data-theme-id'))).toEqual(['system', 'light', 'dark', 'slashdot', 'boo2', 'dompie', 'black-bean-burrito'])
    expect(cards[0].findAll('.mini')).toHaveLength(2)
    expect(cards[4].classes()).toContain('current')
    expect(cards[4].find('button').attributes('aria-pressed')).toBe('true')
    expect(cards[4].find('.mini').attributes('style')).toContain('--p-title: #e56f7f')
    expect(cards[4].find('.note').exists()).toBe(true)
    for (const b of w.findAll('button')) expect(b.attributes('data-icon')).toBe('theme')
  })

  it('saves the picked theme to display prefs', async () => {
    const { w, stubs } = setup('boo2')
    await w.find('li[data-theme-id="dompie"] button').trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('display').theme).toBe('dompie')
    expect(stubs.toasts.at(-1)).toMatchObject({ message: 'Theme set to Dompie.', kind: 'success' })
    expect(w.find('li[data-theme-id="dompie"]').classes()).toContain('current')
    expect(document.documentElement.dataset.bmTheme).toBe('dompie')
  })

  it('names System, Light and Dark from the messages', () => {
    const { w } = setup('boo2')
    const label = id => w.find(`li[data-theme-id="${id}"] button`).text()
    expect(label('system')).toBe(messages.system)
    expect(label('light')).toBe(messages.lightHalf)
    expect(label('dark')).toBe(messages.darkHalf)
    expect(label('dompie')).toBe('Dompie')
  })

  it('treats an unknown saved id as System', () => {
    const { w } = setup('methodical')
    expect(w.find('li.current').attributes('data-theme-id')).toBe('system')
  })
})
