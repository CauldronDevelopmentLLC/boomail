// plugins/ai-pane.js: the aside entry, its enabled() and the messages.

import { describe, it, expect, vi } from 'vitest'

const plugins = vi.hoisted(() => {
  const list = []
  globalThis.defineNuxtPlugin = def => { list.push(def); return def }
  return list
})

import { reactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { aside } from '#shared/registries.js'
import { check } from '#shared/schema.js'
import { ICON_NAMES_ALL } from '#shared/kit-api.js'
import plugin from '../../plugins/ai-pane.js'
import { ASIDE, PANE_MESSAGES } from '../../lib/pane/register.js'
import AiPane from '../../components/pane/AiPane.vue'

describe('ai:pane plugin', () => {
  it('is an object plugin that depends on core', () => {
    expect(plugins).toContain(plugin)
    expect(plugin.name).toBe('ai:pane')
    expect(plugin.dependsOn).toEqual(expect.arrayContaining(['core:registry', 'core:i18n', 'core:session']))
  })

  it('registers the pane as the aside, shown only while AI is enabled', () => {
    const stubs = createPluginStubs({ reactive, ai: { site: true, enabled: false } })
    plugin.setup({ vueApp: { config: { globalProperties: stubs.globals } } })
    const [entry] = stubs.$registry.asides
    expect(check(aside, entry).ok).toBe(true)
    expect(entry).toMatchObject({ ...ASIDE, component: AiPane })
    expect(ICON_NAMES_ALL).toEqual(expect.arrayContaining([entry.icon, entry.iconOff]))
    expect(stubs.$registry.aside).toBe(null)
    stubs.$session.ai.enabled = true
    expect(stubs.$registry.aside).toMatchObject({ id: 'assistant' })
  })

  it('adds the texts in every language', () => {
    const stubs = createPluginStubs({ reactive })
    plugin.setup({ vueApp: { config: { globalProperties: stubs.globals } } })
    expect(stubs.$t('ai.pane.label')).toBe('Assistant')
    for (const [lang, msgs] of Object.entries(PANE_MESSAGES)) {
      stubs.$t.locale = lang
      expect(stubs.$t('ai.pane.label')).toBe(msgs['pane.label'])
    }
    expect(Object.keys(PANE_MESSAGES).sort()).toEqual(stubs.$t.languages.slice().sort())
  })
})
