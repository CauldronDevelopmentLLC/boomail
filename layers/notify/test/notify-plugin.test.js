// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { reactive, nextTick } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { notifyStore } from '../stores/notify.js'

describe('notify plugin', () => {
  it('adds messages and the Notifications section under General, and clears counts on sign out', async () => {
    vi.stubGlobal('defineNuxtPlugin', def => def)
    const { default: plugin } = await import('../plugins/notify.js')
    expect(plugin.name).toBe('notify')
    expect(plugin.dependsOn).toContain('core:registry')
    document.title = 'boomail'
    const stubs = createPluginStubs({ reactive })
    const router = { push() {}, afterEach: () => () => {} }
    plugin.setup({ vueApp: { config: { globalProperties: stubs.globals } }, $router: router })

    expect(stubs.$registry.optionsPanels).toEqual([])
    expect(stubs.$registry.sectionsFor('general').map(p => [p.id, p.layer, p.panel]))
      .toEqual([['notifications', 'notify', 'general']])
    expect(stubs.$t('notify.panel')).toBe('Notifications')

    stubs.emit('folder', { path: 'INBOX', total: 3, unseen: 2 })
    expect(document.title).toBe('(2) boomail')
    stubs.$session.loggedIn = false
    await nextTick()
    expect(notifyStore.folders).toEqual({})
    expect(document.title).toBe('boomail')
  })
})
