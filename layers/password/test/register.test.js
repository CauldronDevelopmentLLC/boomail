// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { href } from '#shared/routes.js'
import { ACTION_ICONS } from '#shared/kit-api.js'
import { registerPassword } from '../lib/register.js'
import PasswordChangePanel from '../components/PasswordChangePanel.vue'

describe('registerPassword', () => {
  it('adds the password options panel and its text', () => {
    const stubs = createPluginStubs({ reactive })
    registerPassword(stubs.globals)
    expect(stubs.$registry.optionsPanels).toHaveLength(1)
    const p = stubs.$registry.optionsPanels[0]
    expect(p).toMatchObject({ id: 'password', layer: 'password', label: 'password.title', icon: 'password' })
    expect(p.component.name).toBe(PasswordChangePanel.name)
    expect(ACTION_ICONS[p.icon]).toBeTruthy()
    expect(href('options', { panel: p.id })).toBe('/options/password')
    expect(stubs.$t('password.title')).toBe('Password')
  })
})
