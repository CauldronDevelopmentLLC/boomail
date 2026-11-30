// @vitest-environment happy-dom
// Options › AI: registration, the panel (on/off, model, effort,
// auto-compact, instructions, memory, Save and Cancel), the key section,
// the notes list and the usage table, on the plugin stubs. The API stubs
// sit on the AiStore stub and the route's own model join.
import { describe, it, expect } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import { createAiStoreStub } from '#shared/server-helpers.js'
import { siteDefaults } from '#shared/ai-site.js'
import { OPTIONS_PANELS } from '#shared/routes.js'
import { summarizeUsage, currentMonth } from '#shared/ai-store.js'
import { register, addMessages, PANEL, MESSAGES } from '../../lib/options/register.js'
import { joinModels } from '../../lib/options/server.js'
import AiPanel from '../../components/options/AiPanel.vue'
import AiKey from '../../components/options/AiKey.vue'
import AiMemoryList from '../../components/options/AiMemoryList.vue'
import AiUsage from '../../components/options/AiUsage.vue'
import { kitStubs } from './kit-stubs.js'
import { GOOD_KEY, BAD_KEY, LIVE_MODELS } from './provider-stub.js'

const T0 = '2026-11-20T10:00:00Z'

// A browser-side world: the AiStore stub behind the ai.* endpoint stubs.
function world({ key = null, files = {}, usage = [], prefs, live = LIVE_MODELS, site = siteDefaults(), ai = { site: true, enabled: false } } = {}) {
  const state = { key, keyAt: key ? T0 : null, files: new Map(Object.entries(files).map(([f, text]) => [f, { text, updatedAt: T0 }])), usage }
  const store = createAiStoreStub(state)
  let stubs
  const check = k => (k === GOOD_KEY ? { label: 'sk-or-v1-...abcd', limit: 20, usage: 3.42 } : null)
  const api = {
    'ai.getKey': async () => {
      const info = await store.keyInfo()
      if (!info.set) return info
      const c = check(state.key)
      return c ? { ...info, ...c, check: 'ok' } : { ...info, check: 'refused' }
    },
    'ai.putKey': async body => {
      const c = check(body.key)
      if (!c) throw apiError('AI_KEY_INVALID', 'The AI provider refused this key.', 'key')
      return { ...(await store.setKey(body.key)), ...c, check: 'ok' }
    },
    'ai.removeKey': async () => { await store.removeKey() },
    'ai.models': async () => joinModels(site, live, { hasKey: !!state.key, wanted: stubs.$prefs.get('ai').model }),
    'ai.getMemory': async q => store.read(q.scope, q.key ?? null),
    'ai.putMemory': async b => store.write(b.scope, b.key ?? null, b.text),
    'ai.listMemory': async () => ({ files: await store.list() }),
    'ai.usage': async q => {
      const month = q.month || currentMonth()
      return summarizeUsage(await store.readUsage(month), month)
    }
  }
  stubs = createPluginStubs({ reactive, api, prefs, ai })
  addMessages(stubs.$t)
  let refreshed = 0
  stubs.$session.refresh = async () => { refreshed++ }
  return { stubs, state, refreshed: () => refreshed }
}

async function mountIt(component, w) {
  const wrapper = mount(component, { global: { mocks: w.stubs.globals, stubs: kitStubs }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

const button = (wrapper, cls) => wrapper.find(`button.${cls}`)
const callsOf = (w, id) => w.stubs.calls.filter(c => c.id === id)

describe('registration', () => {
  it('adds the panel once the site has AI, and the texts in every language', async () => {
    const stubs = createPluginStubs({ reactive, ai: { site: false, enabled: false } })
    register(stubs)
    expect(stubs.$registry.optionsPanels).toEqual([])
    expect(stubs.$t('ai.options.saveKey')).toBe('Save key')
    stubs.$t.locale = 'de'
    expect(stubs.$t('ai.options.saveKey')).toBe('Schlüssel speichern')
    stubs.$session.ai = { site: true, enabled: false }
    await nextTick()
    stubs.$session.ai = { site: true, enabled: true }
    await nextTick()
    expect(stubs.$registry.optionsPanels.map(p => [p.id, p.icon, p.label])).toEqual([[OPTIONS_PANELS.ai, 'assistant', 'ai.options.nav']])
    expect(PANEL.id).toBe('ai')
  })

  it('has the same keys and placeholders in every language', () => {
    const en = MESSAGES.en
    const holes = v => [...v.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
    for (const [lang, m] of Object.entries(MESSAGES)) {
      expect(Object.keys(m).sort(), lang).toEqual(Object.keys(en).sort())
      for (const k of Object.keys(en)) {
        expect(m[k], `${lang} ${k}`).toBeTruthy()
        expect(holes(m[k]), `${lang} ${k}`).toBe(holes(en[k]))
      }
    }
  })
})

describe('panel', () => {
  it('loads the settings, the files and the models', async () => {
    const w = world({ key: GOOD_KEY, files: { 'instructions.md': 'Answer in German.', 'memory.md': '# People' }, prefs: { ai: { enabled: true, effort: 'high', autoCompact: false } } })
    const wrapper = await mountIt(AiPanel, w)
    expect(wrapper.find('.enabled input').element.checked).toBe(true)
    expect(wrapper.find('.auto-compact input').element.checked).toBe(false)
    expect(wrapper.find('.instructions textarea').element.value).toBe('Answer in German.')
    expect(wrapper.find('.memory textarea').element.value).toBe('# People')
    expect(wrapper.find('.effort select').element.value).toBe('high')
    const options = wrapper.findAll('.model option').map(o => o.text())
    expect(options).toEqual([
      'Site default (Fast · Meta: Muse Ember)',
      'Fast · Meta: Muse Ember',
      'Balanced · OpenAI: GPT-6.2 Sol',
      'Best · Anthropic: Claude Opus 5.5'
    ])
    expect(wrapper.find('.model .bm-hint').text()).toBe('1,000,000 tokens of context · $0.10 in, $0.50 out per million tokens')
    expect(wrapper.find('.instructions .bm-hint').text()).toContain('17 bytes of 8 KB')
    expect(button(wrapper, 'save').element.disabled).toBe(true)
  })

  it('offers only the models the key can use, and says when the model ignores effort', async () => {
    const site = { ...siteDefaults(), models: [...siteDefaults().models, { id: 'example/no-tools-1', label: 'Tiny', default: false }] }
    const live = LIVE_MODELS.map(m => (m.id === 'openai/gpt-6.2-sol' ? { ...m, reasoning: false } : m))
    const w = world({ key: GOOD_KEY, site, live })
    const wrapper = await mountIt(AiPanel, w)
    expect(wrapper.findAll('.model option').map(o => o.element.value)).toEqual(['', 'meta/muse-ember', 'openai/gpt-6.2-sol', 'anthropic/claude-opus-5.5'])
    expect(wrapper.find('.effort .bm-hint').text()).toBe('More effort gives careful answers, but they take longer and cost more.')
    await wrapper.find('.model select').setValue('openai/gpt-6.2-sol')
    expect(wrapper.find('.effort .bm-hint').text()).toBe('This model ignores the effort.')
  })

  it('without a key: asks for one, and offers only the default', async () => {
    const w = world()
    const wrapper = await mountIt(AiPanel, w)
    expect(wrapper.find('.model-needs-key').exists()).toBe(true)
    expect(wrapper.findAll('.model option')).toHaveLength(1)
    await wrapper.find('.enabled input').setValue(true)
    expect(wrapper.find('.need-key').text()).toBe('Save an OpenRouter key below before you turn it on.')
  })

  it('shows the notice when the saved model is gone, until the user picks again', async () => {
    const w = world({ key: GOOD_KEY, prefs: { ai: { model: 'anthropic/claude-fable-5.2' } } })
    const wrapper = await mountIt(AiPanel, w)
    expect(wrapper.find('.model-notice').text()).toBe('Your model is no longer offered. The site default is used.')
    const last = wrapper.findAll('.model option').at(-1)
    expect(last.text()).toBe('anthropic/claude-fable-5.2 (not available)')
    expect(last.element.disabled).toBe(true)
    await wrapper.find('.model select').setValue('')
    expect(wrapper.find('.model-notice').exists()).toBe(false)
  })

  it('saves prefs and files, then refreshes the session when on/off changed', async () => {
    const w = world({ key: GOOD_KEY })
    const wrapper = await mountIt(AiPanel, w)
    await wrapper.find('.enabled input').setValue(true)
    await wrapper.find('.model select').setValue('anthropic/claude-opus-5.5')
    await wrapper.find('.effort select').setValue('low')
    await wrapper.find('.instructions textarea').setValue('Keep drafts short.')
    expect(wrapper.find('.unsaved').exists()).toBe(true)
    await button(wrapper, 'save').trigger('click')
    await flushPromises()
    expect(w.stubs.$prefs.get('ai')).toEqual({ enabled: true, model: 'anthropic/claude-opus-5.5', effort: 'low', autoCompact: true })
    expect(w.state.files.get('instructions.md').text).toBe('Keep drafts short.')
    expect(callsOf(w, 'ai.putMemory').map(c => c.args[0].scope)).toEqual(['instructions'])
    expect(w.refreshed()).toBe(1)
    expect(w.stubs.toasts.at(-1)).toMatchObject({ message: 'Assistant settings saved.', kind: 'success' })
    expect(button(wrapper, 'save').element.disabled).toBe(true)
    // The models are asked again for the new pick.
    expect(callsOf(w, 'ai.models')).toHaveLength(2)
  })

  it('does not refresh the session when on/off did not change', async () => {
    const w = world({ key: GOOD_KEY })
    const wrapper = await mountIt(AiPanel, w)
    await wrapper.find('.memory textarea').setValue('# Work\n- Northwind is a client.')
    await button(wrapper, 'save').trigger('click')
    await flushPromises()
    expect(w.state.files.get('memory.md').text).toBe('# Work\n- Northwind is a client.')
    expect(w.refreshed()).toBe(0)
  })

  it('Cancel takes the changes back', async () => {
    const w = world({ files: { 'memory.md': 'old' } })
    const wrapper = await mountIt(AiPanel, w)
    await wrapper.find('.memory textarea').setValue('new')
    await wrapper.find('.auto-compact input').setValue(false)
    await button(wrapper, 'cancel').trigger('click')
    expect(wrapper.find('.memory textarea').element.value).toBe('old')
    expect(wrapper.find('.auto-compact input').element.checked).toBe(true)
    expect(callsOf(w, 'ai.putMemory')).toEqual([])
  })

  it('will not save text over the cap', async () => {
    const w = world()
    const wrapper = await mountIt(AiPanel, w)
    await wrapper.find('.instructions textarea').setValue('x'.repeat(8193))
    expect(wrapper.find('.instructions .bm-error').text()).toBe('Too long: at most 8 KB.')
    expect(button(wrapper, 'save').element.disabled).toBe(true)
  })

  it('puts Save and Cancel in the options action bar', async () => {
    const bar = document.createElement('div')
    bar.id = 'bm-options-actions'
    document.body.appendChild(bar)
    try {
      const w = world()
      const wrapper = await mountIt(AiPanel, w)
      await nextTick()
      expect(bar.querySelector('button.save')).not.toBeNull()
      expect(bar.querySelector('button.cancel')).not.toBeNull()
      wrapper.unmount()
    } finally {
      bar.remove()
    }
  })

  it('shows a load error', async () => {
    const w = world()
    w.stubs.$api.ai.getMemory = async () => { throw apiError('AI_DISABLED', 'The assistant is off on this server.') }
    const wrapper = await mountIt(AiPanel, w)
    expect(wrapper.find('.load-error').text()).toContain('The assistant is off on this server.')
  })
})

describe('key', () => {
  it('shows only the last 4 characters and what OpenRouter says', async () => {
    const w = world({ key: GOOD_KEY })
    const wrapper = await mountIt(AiKey, w)
    expect(wrapper.find('.key-last4').text()).toBe('Key ending in …abcd')
    expect(wrapper.find('.key-usage').text()).toBe('$3.42 used of $20.00')
    expect(wrapper.html()).not.toContain(GOOD_KEY)
    expect(wrapper.find('.key-input').exists()).toBe(false)
    expect(wrapper.emitted('change')[0]).toEqual([{ set: true, last4: 'abcd' }])
  })

  it('saves a new key and clears the field', async () => {
    const w = world()
    const wrapper = await mountIt(AiKey, w)
    expect(wrapper.find('.key-none').exists()).toBe(true)
    const input = wrapper.find('.key-input input')
    expect(input.attributes('type')).toBe('password')
    await input.setValue(GOOD_KEY)
    await button(wrapper, 'save-key').trigger('click')
    await flushPromises()
    expect(callsOf(w, 'ai.putKey')[0].args[0]).toEqual({ key: GOOD_KEY })
    expect(w.state.key).toBe(GOOD_KEY)
    expect(wrapper.find('.key-last4').text()).toBe('Key ending in …abcd')
    expect(wrapper.find('.key-input').exists()).toBe(false)
    expect(wrapper.html()).not.toContain(GOOD_KEY)
    expect(wrapper.emitted('change').at(-1)).toEqual([{ set: true, last4: 'abcd' }])
  })

  it('says when OpenRouter refuses a key', async () => {
    const w = world({ key: GOOD_KEY })
    const wrapper = await mountIt(AiKey, w)
    await button(wrapper, 'replace-key').trigger('click')
    await wrapper.find('.key-input input').setValue(BAD_KEY)
    await button(wrapper, 'save-key').trigger('click')
    await flushPromises()
    expect(wrapper.find('.key-input .bm-error').text()).toBe('OpenRouter refused this key. Check that you copied all of it.')
    expect(w.state.key).toBe(GOOD_KEY)
    await button(wrapper, 'cancel-key').trigger('click')
    expect(wrapper.find('.key-input').exists()).toBe(false)
  })

  it('checks the key', async () => {
    const w = world({ key: GOOD_KEY })
    const wrapper = await mountIt(AiKey, w)
    await button(wrapper, 'check-key').trigger('click')
    await flushPromises()
    expect(wrapper.find('.check-result').text()).toBe('OpenRouter accepts the key.')
    w.state.key = BAD_KEY
    await button(wrapper, 'check-key').trigger('click')
    await flushPromises()
    expect(wrapper.find('.check-result').text()).toBe('OpenRouter refused this key.')
    w.stubs.$api.ai.getKey = async () => ({ set: true, last4: 'zzzz', updatedAt: T0, check: 'failed' })
    await button(wrapper, 'check-key').trigger('click')
    await flushPromises()
    expect(wrapper.find('.check-result').text()).toBe('OpenRouter could not be reached. Try again later.')
    expect(wrapper.find('.key-last4').text()).toBe('Key ending in …zzzz')
  })

  it('removes the key after asking', async () => {
    const w = world({ key: GOOD_KEY })
    const wrapper = await mountIt(AiKey, w)
    await button(wrapper, 'remove-key').trigger('click')
    expect(wrapper.find('.bm-dialog').text()).toContain('Remove the key?')
    await button(wrapper, 'confirm-remove').trigger('click')
    await flushPromises()
    expect(w.state.key).toBeNull()
    expect(wrapper.find('.key-none').exists()).toBe(true)
    expect(wrapper.find('.bm-dialog').exists()).toBe(false)
    expect(wrapper.emitted('change').at(-1)).toEqual([{ set: false, last4: null }])
  })

  it('the panel asks for the models again after a key change', async () => {
    const w = world()
    const wrapper = await mountIt(AiPanel, w)
    expect(callsOf(w, 'ai.models')).toHaveLength(1)
    await wrapper.find('.key-input input').setValue(GOOD_KEY)
    await button(wrapper, 'save-key').trigger('click')
    await flushPromises()
    expect(callsOf(w, 'ai.models')).toHaveLength(2)
    expect(wrapper.findAll('.model option')).toHaveLength(4)
  })
})

describe('notes on people and domains', () => {
  const files = { 'memory.md': 'mine', 'contacts/ann@example.com.md': 'Ann runs Northwind.', 'domains/example.org.md': 'A supplier.' }

  it('lists the address and domain files only', async () => {
    const w = world({ files })
    const wrapper = await mountIt(AiMemoryList, w)
    const rows = wrapper.findAll('li.note')
    expect(rows.map(r => r.attributes('data-key'))).toEqual(['ann@example.com', 'example.org'])
    expect(rows[0].text()).toContain('Person')
    expect(rows[1].text()).toContain('Domain')
  })

  it('edits a note', async () => {
    const w = world({ files })
    const wrapper = await mountIt(AiMemoryList, w)
    await wrapper.findAll('button.edit-note')[0].trigger('click')
    await flushPromises()
    const ta = wrapper.find('.note-text textarea')
    expect(ta.element.value).toBe('Ann runs Northwind.')
    await ta.setValue('Ann runs Northwind. Prefers short mail.')
    await button(wrapper, 'save-note').trigger('click')
    await flushPromises()
    expect(w.state.files.get('contacts/ann@example.com.md').text).toBe('Ann runs Northwind. Prefers short mail.')
    expect(wrapper.find('.bm-dialog').exists()).toBe(false)
    expect(wrapper.find('li.note').text()).toContain('39 bytes')
  })

  it('deletes a note after asking', async () => {
    const w = world({ files })
    const wrapper = await mountIt(AiMemoryList, w)
    await wrapper.findAll('button.delete-note')[1].trigger('click')
    expect(wrapper.find('.delete-text').text()).toBe('The assistant forgets what it noted about example.org.')
    await button(wrapper, 'confirm-delete').trigger('click')
    await flushPromises()
    expect(w.state.files.has('domains/example.org.md')).toBe(false)
    expect(wrapper.findAll('li.note')).toHaveLength(1)
    expect(callsOf(w, 'ai.putMemory')[0].args[0]).toEqual({ scope: 'domain', key: 'example.org', text: '' })
  })

  it('says when there are none', async () => {
    const w = world()
    const wrapper = await mountIt(AiMemoryList, w)
    expect(wrapper.find('.bm-empty').text()).toContain('No notes yet')
  })
})

describe('usage', () => {
  it('shows this month per model and the total', async () => {
    const month = currentMonth()
    const usage = [
      { time: `${month}-01T10:00:00Z`, kind: 'turn', model: 'meta/muse-ember', promptTokens: 2400, completionTokens: 30, cost: 0.000255, toolCalls: 2 },
      { time: `${month}-01T11:00:00Z`, kind: 'turn', model: 'anthropic/claude-opus-5.5', promptTokens: 5000, completionTokens: 500, cost: 0.03, toolCalls: 0 }
    ]
    const w = world({ usage })
    const wrapper = await mountIt(AiUsage, w)
    expect(wrapper.findAll('tbody tr')).toHaveLength(2)
    const total = wrapper.find('tr.total')
    expect(total.text()).toContain('Total')
    expect(total.text()).toContain('7,400')
    expect(wrapper.find('.total-cost').text()).toBe('$0.0303')
  })

  it('says when nothing was used', async () => {
    const w = world()
    const wrapper = await mountIt(AiUsage, w)
    expect(wrapper.find('.usage-empty').text()).toMatch(/^No use in \w+ \d{4}\.$/)
  })
})
