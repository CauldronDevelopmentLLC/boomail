// Options › AI routes: key, models, memory, memory list and usage, on the
// AiStore stub and a provider stub from the recorded OpenRouter answers.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { callRoute, setServerStubs } from '#test/contract.js'
import { getKey, putKey, removeKey, models, getMemory, putMemory, listMemory, usage } from '#shared/api/ai.js'
import { siteDefaults, SITE_OFF } from '#shared/ai-site.js'
import { agentBeginTurn, agentChat, agentResetTurns } from '../../server/lib/agent/turns.js'
import { currentMonth } from '#shared/ai-store.js'
import { setProviderFactory, clearProviderFactories } from '../../lib/options/provider.js'
import { stubProvider, GOOD_KEY, BAD_KEY, LIVE_MODELS } from './provider-stub.js'
import keyGet from '../../server/api/ai/key.get.js'
import keyPut from '../../server/api/ai/key.put.js'
import keyDelete from '../../server/api/ai/key.delete.js'
import modelsGet from '../../server/api/ai/models.get.js'
import memoryGet from '../../server/api/ai/memory.get.js'
import memoryPut from '../../server/api/ai/memory.put.js'
import memoryList from '../../server/api/ai/memory/list.get.js'
import usageGet from '../../server/api/ai/usage.get.js'

let provider

function useProvider(opts) {
  provider = stubProvider(opts)
  setProviderFactory('openrouter', () => provider)
  return provider
}

beforeEach(() => {
  // No test may reach OpenRouter.
  vi.stubGlobal('fetch', () => Promise.reject(new Error('No network in tests.')))
  useProvider()
})

afterEach(() => {
  agentResetTurns()
  clearProviderFactories()
  vi.unstubAllGlobals()
})

describe('key', () => {
  it('without a key says so, and never asks the provider', async () => {
    setServerStubs()
    const r = await callRoute(getKey, keyGet)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ set: false, last4: null, updatedAt: null })
    expect(provider.calls).toEqual([])
  })

  it('shows the last 4 characters and the provider check, never the key', async () => {
    setServerStubs({ ai: { key: GOOD_KEY } })
    const r = await callRoute(getKey, keyGet)
    expect(r.body).toEqual({ set: true, last4: 'abcd', updatedAt: '2026-11-23T00:00:00Z', label: 'sk-or-v1-...abcd', limit: 20, usage: 3.42, check: 'ok' })
    expect(JSON.stringify(r.body)).not.toContain(GOOD_KEY)
  })

  it('says refused or failed when the provider refuses the key or is down', async () => {
    setServerStubs({ ai: { key: BAD_KEY } })
    let r = await callRoute(getKey, keyGet)
    expect(r.body).toEqual({ set: true, last4: 'zzzz', updatedAt: '2026-11-23T00:00:00Z', check: 'refused' })
    useProvider({ fail: 'check' })
    setServerStubs({ ai: { key: GOOD_KEY } })
    r = await callRoute(getKey, keyGet)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ set: true, last4: 'abcd', updatedAt: '2026-11-23T00:00:00Z', check: 'failed' })
  })

  it('checks a new key first, then saves it', async () => {
    const stubs = setServerStubs()
    const r = await callRoute(putKey, keyPut, { body: { key: GOOD_KEY } })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ set: true, last4: 'abcd', label: 'sk-or-v1-...abcd', limit: 20, usage: 3.42, check: 'ok' })
    expect(JSON.stringify(r.body)).not.toContain(GOOD_KEY)
    expect(stubs.ai.key).toBe(GOOD_KEY)
    expect(provider.calls).toEqual([['checkKey', 'good']])
  })

  it('refuses a key the provider refuses, and keeps the old one', async () => {
    const stubs = setServerStubs({ ai: { key: GOOD_KEY } })
    const r = await callRoute(putKey, keyPut, { body: { key: BAD_KEY } })
    expect(r.status).toBe(422)
    expect(r.body.error).toMatchObject({ code: 'AI_KEY_INVALID', field: 'key' })
    expect(r.body.error.message).not.toContain(BAD_KEY)
    expect(stubs.ai.key).toBe(GOOD_KEY)
  })

  it('passes provider failures on and saves nothing', async () => {
    useProvider({ fail: 'check' })
    const stubs = setServerStubs()
    const r = await callRoute(putKey, keyPut, { body: { key: GOOD_KEY } })
    expect(r.status).toBe(502)
    expect(r.body.error.code).toBe('AI_PROVIDER')
    expect(stubs.ai.key).toBeNull()
  })

  it('answers AI_PROVIDER when the provider cannot check keys', async () => {
    setProviderFactory('openrouter', () => ({ id: 'openrouter', chat() {} }))
    setServerStubs()
    const r = await callRoute(putKey, keyPut, { body: { key: GOOD_KEY } })
    expect(r.body.error.code).toBe('AI_PROVIDER')
  })

  it('removes the key, even while the site is off', async () => {
    const stubs = setServerStubs({ ai: { key: GOOD_KEY }, site: SITE_OFF })
    const r = await callRoute(removeKey, keyDelete)
    expect(r.status).toBe(204)
    expect(stubs.ai.key).toBeNull()
  })

  it('removing the key stops the user running and paused turns, not another user ones', async () => {
    const stubs = setServerStubs({ ai: { key: GOOD_KEY } })
    const mine = agentBeginTurn(stubs.session, 'c1')
    const settled = []
    agentChat(stubs.session, 'c2', { create: true }).paused = { settle: reason => settled.push(reason) }
    const bo = { id: 's2', user: 'bo@example.com' }
    const other = agentBeginTurn(bo, 'c9')
    agentChat(bo, 'c8', { create: true }).paused = { settle: reason => settled.push(`bo:${reason}`) }
    const r = await callRoute(removeKey, keyDelete)
    expect(r.status).toBe(204)
    expect(mine.signal.aborted).toBe(true)
    expect(mine.signal.reason).toBe('user')
    expect(settled).toEqual(['user'])
    expect(other.signal.aborted).toBe(false)
  })

  it('refuses a request without a session', async () => {
    setServerStubs()
    const r = await callRoute(getKey, keyGet, { session: null })
    expect(r.status).toBe(401)
  })
})

describe('models', () => {
  it('without a key: live names and prices, nothing available', async () => {
    setServerStubs()
    const r = await callRoute(models, modelsGet)
    expect(r.body.efforts).toEqual(['low', 'medium', 'high'])
    expect(r.body.notice).toBeNull()
    expect(r.body.models.map(m => [m.id, m.label, m.default, m.available])).toEqual([
      ['meta/muse-ember', 'Fast', true, false],
      ['openai/gpt-6.2-sol', 'Balanced', false, false],
      ['anthropic/claude-opus-5.5', 'Best', false, false]
    ])
    expect(r.body.models[0]).toMatchObject({ name: 'Meta: Muse Ember', contextLength: 1000000, priceIn: 0.1, priceOut: 0.5, reasoning: true })
    expect(provider.calls).toEqual([['listModels', 'none']])
  })

  it('with a key: the models that have tools are available', async () => {
    const site = { ...siteDefaults(), models: [...siteDefaults().models, { id: 'example/no-tools-1', label: 'Tiny', default: false }] }
    setServerStubs({ ai: { key: GOOD_KEY }, site })
    const r = await callRoute(models, modelsGet)
    expect(r.body.models.map(m => m.available)).toEqual([true, true, true, false])
    expect(r.body.models[3]).toMatchObject({ name: 'Example: No Tools 1', reasoning: false, priceIn: 0 })
  })

  it('notices a pick the site dropped', async () => {
    setServerStubs({ ai: { key: GOOD_KEY }, prefs: { ai: { model: 'anthropic/claude-fable-5.2' } } })
    const r = await callRoute(models, modelsGet)
    expect(r.body.notice).toBe('model_gone')
  })

  it('notices a pick that left the provider', async () => {
    useProvider({ models: LIVE_MODELS.filter(m => m.id !== 'openai/gpt-6.2-sol') })
    setServerStubs({ ai: { key: GOOD_KEY }, prefs: { ai: { model: 'openai/gpt-6.2-sol' } } })
    const r = await callRoute(models, modelsGet)
    expect(r.body.notice).toBe('model_gone')
    expect(r.body.models[1]).toMatchObject({ name: '', available: false, priceIn: null, contextLength: null })
  })

  it('notices a pick the key cannot use with tools', async () => {
    useProvider({ models: LIVE_MODELS.map(m => (m.id === 'anthropic/claude-opus-5.5' ? { ...m, tools: false } : m)) })
    setServerStubs({ ai: { key: GOOD_KEY }, prefs: { ai: { model: 'anthropic/claude-opus-5.5' } } })
    const r = await callRoute(models, modelsGet)
    expect(r.body.notice).toBe('model_unavailable')
  })

  it('still answers the site models when the provider is down', async () => {
    useProvider({ fail: 'list' })
    setServerStubs({ ai: { key: GOOD_KEY }, prefs: { ai: { model: 'openai/gpt-6.2-sol' } } })
    const r = await callRoute(models, modelsGet)
    expect(r.status).toBe(200)
    expect(r.body.notice).toBeNull()
    expect(r.body.models.every(m => !m.available && m.priceIn === null)).toBe(true)
  })

  it('works while AI is off for the user, not when the site is off', async () => {
    setServerStubs({ prefs: { ai: { enabled: false } } })
    expect((await callRoute(models, modelsGet)).status).toBe(200)
    setServerStubs({ site: SITE_OFF })
    const r = await callRoute(models, modelsGet)
    expect(r.status).toBe(403)
    expect(r.body.error.code).toBe('AI_DISABLED')
  })
})

describe('memory', () => {
  it('reads a missing file as empty text with its cap', async () => {
    setServerStubs()
    const r = await callRoute(getMemory, memoryGet, { query: { scope: 'user' } })
    expect(r.body).toEqual({ scope: 'user', key: null, text: '', size: 0, max: 32768, updatedAt: null })
    const i = await callRoute(getMemory, memoryGet, { query: { scope: 'instructions' } })
    expect(i.body.max).toBe(8192)
  })

  it('writes and reads back memory, instructions and a contact file', async () => {
    const stubs = setServerStubs()
    let r = await callRoute(putMemory, memoryPut, { body: { scope: 'user', text: '# People\n- Ann runs Northwind.\n' } })
    expect(r.body).toMatchObject({ scope: 'user', key: null, size: 31, max: 32768 })
    expect(r.body.updatedAt).toBeTruthy()
    r = await callRoute(putMemory, memoryPut, { body: { scope: 'instructions', text: 'Answer in German.' } })
    expect(r.body.text).toBe('Answer in German.')
    r = await callRoute(putMemory, memoryPut, { body: { scope: 'address', key: ' Ann@Example.com ', text: 'Prefers short mail.' } })
    expect(r.body).toMatchObject({ scope: 'address', key: 'ann@example.com', text: 'Prefers short mail.' })
    expect(stubs.ai.files.get('contacts/ann@example.com.md').text).toBe('Prefers short mail.')
    r = await callRoute(getMemory, memoryGet, { query: { scope: 'address', key: 'ann@example.com' } })
    expect(r.body.text).toBe('Prefers short mail.')
  })

  it('empty text deletes an address or domain file', async () => {
    const stubs = setServerStubs({ ai: { files: { 'domains/example.org.md': 'A supplier.' } } })
    const r = await callRoute(putMemory, memoryPut, { body: { scope: 'domain', key: 'example.org', text: '' } })
    expect(r.body).toMatchObject({ text: '', size: 0, updatedAt: null })
    expect(stubs.ai.files.has('domains/example.org.md')).toBe(false)
  })

  it('refuses text over the cap with TOO_LARGE', async () => {
    setServerStubs()
    let r = await callRoute(putMemory, memoryPut, { body: { scope: 'instructions', text: 'x'.repeat(8193) } })
    expect(r.status).toBe(413)
    expect(r.body.error).toMatchObject({ code: 'TOO_LARGE', field: 'text' })
    // The cap is in UTF-8 bytes: 16,385 two-byte characters pass the body schema but not the 32 KB cap.
    r = await callRoute(putMemory, memoryPut, { body: { scope: 'user', text: 'ä'.repeat(16385) } })
    expect(r.body.error.code).toBe('TOO_LARGE')
    r = await callRoute(putMemory, memoryPut, { body: { scope: 'user', text: 'x'.repeat(32768) } })
    expect(r.status).toBe(200)
  })

  it('refuses a bad key or a key on a scope without one', async () => {
    setServerStubs()
    let r = await callRoute(putMemory, memoryPut, { body: { scope: 'address', key: '../etc/passwd', text: 'x' } })
    expect(r.status).toBe(400)
    expect(r.body.error.field).toBe('key')
    r = await callRoute(putMemory, memoryPut, { body: { scope: 'address', text: 'x' } })
    expect(r.body.error.field).toBe('key')
    r = await callRoute(getMemory, memoryGet, { query: { scope: 'user', key: 'ann@example.com' } })
    expect(r.body.error.field).toBe('key')
  })

  it('lists every file, user and instructions first', async () => {
    setServerStubs({ ai: { files: { 'memory.md': 'abc', 'contacts/ann@example.com.md': 'Ann', 'domains/example.org.md': 'Org' } } })
    const r = await callRoute(listMemory, memoryList)
    expect(r.body.files).toEqual([
      { scope: 'user', key: null, size: 3, updatedAt: '2026-11-23T00:00:00Z' },
      { scope: 'instructions', key: null, size: 0, updatedAt: null },
      { scope: 'address', key: 'ann@example.com', size: 3, updatedAt: '2026-11-23T00:00:00Z' },
      { scope: 'domain', key: 'example.org', size: 3, updatedAt: '2026-11-23T00:00:00Z' }
    ])
  })

  it('answers AI_DISABLED when the site is off', async () => {
    setServerStubs({ site: SITE_OFF })
    for (const [e, h, o] of [[getKey, keyGet, {}], [putKey, keyPut, { body: { key: GOOD_KEY } }], [usage, usageGet, {}], [getMemory, memoryGet, { query: { scope: 'user' } }], [putMemory, memoryPut, { body: { scope: 'user', text: '' } }], [listMemory, memoryList, {}]]) {
      const r = await callRoute(e, h, o)
      expect(r.body.error.code, e.id).toBe('AI_DISABLED')
    }
  })
})

describe('usage', () => {
  const lines = [
    { time: '2026-10-31T23:59:00Z', model: 'meta/muse-ember', promptTokens: 999, completionTokens: 9, cost: 1 },
    { time: '2026-11-02T10:00:00Z', model: 'meta/muse-ember', promptTokens: 2400, completionTokens: 30, cost: 0.000255, toolCalls: 2 },
    { time: '2026-11-03T10:00:00Z', kind: 'compact', model: 'meta/muse-ember', promptTokens: 1000, completionTokens: 100, cost: 0.00015 },
    { time: '2026-11-04T10:00:00Z', model: 'anthropic/claude-opus-5.5', promptTokens: 5000, completionTokens: 500, cost: 0.03, toolCalls: 1 },
    { time: '2026-11-05T10:00:00Z', model: 'openai/gpt-6.2-sol', promptTokens: 10, completionTokens: 1, cost: null }
  ]

  it('sums one month, the most costly model first', async () => {
    setServerStubs({ ai: { usage: lines } })
    const r = await callRoute(usage, usageGet, { query: { month: '2026-11' } })
    expect(r.body).toMatchObject({ month: '2026-11', turns: 3, promptTokens: 8410, completionTokens: 631, toolCalls: 3 })
    expect(r.body.cost).toBeCloseTo(0.030405, 9)
    expect(r.body.byModel.map(m => m.model)).toEqual(['anthropic/claude-opus-5.5', 'meta/muse-ember', 'openai/gpt-6.2-sol'])
    expect(r.body.byModel[1]).toMatchObject({ turns: 1, promptTokens: 3400 })
  })

  it('defaults to this month', async () => {
    setServerStubs({ ai: { usage: lines } })
    const r = await callRoute(usage, usageGet)
    expect(r.body.month).toBe(currentMonth())
  })

  it('refuses a bad month', async () => {
    setServerStubs()
    const r = await callRoute(usage, usageGet, { query: { month: '2026-13' }, raw: true })
    expect(r.status).toBe(400)
  })
})
