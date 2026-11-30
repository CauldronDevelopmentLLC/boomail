import { describe, it, expect } from 'vitest'
import { readdirSync } from 'node:fs'
import { check } from '#shared/schema.js'
import { CHUNKS, providerModel } from '#shared/ai-provider.js'
import { createAiFakeProvider, loadAiFakeScript } from '../../server/lib/providers/fake.js'
import { checkAiProvider, createAiProvider, bindAiProvider } from '../../server/lib/providers/provider.js'

const DIR = 'test/fixtures/ai/providers'
const uidValidity = async () => 1762000001

async function collect(iter) {
  const out = []
  for await (const c of iter) out.push(c)
  return out
}

describe('fake provider', () => {
  it('loads every fixture script', () => {
    const names = readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, ''))
    expect(names.length).toBeGreaterThan(10)
    for (const n of names) expect(loadAiFakeScript(DIR, n).name).toBe(n)
  })

  it('plays calls in order, fills refs and turns args into JSON', async () => {
    const p = createAiFakeProvider({ script: 'answer-with-citation', dir: DIR, uidValidity })
    const one = await collect(p.chat({ model: 'meta/muse-ember', messages: [{ role: 'user', content: 'What did Northwind bill me?' }], tools: [{ type: 'function', function: { name: 'search' } }] }))
    expect(one[0]).toEqual({ type: 'tool_call', id: 'call_1', name: 'search', arguments: JSON.stringify({ folder: 'INBOX', text: 'Northwind', where: 'from', countOnly: false }) })
    for (const c of one) expect(check(CHUNKS[c.type], c).ok).toBe(true)
    const tool = { role: 'tool', tool_call_id: 'call_1', content: JSON.stringify({ tool: 'search', untrusted: true, result: {} }) }
    const two = await collect(p.chat({ messages: [tool] }))
    expect(JSON.parse(two[0].arguments)).toEqual({ ref: 'INBOX/1762000001/1' })
    const read = { role: 'tool', tool_call_id: 'call_2', content: JSON.stringify({ tool: 'read_message', untrusted: true, result: {} }) }
    const three = await collect(p.chat({ messages: [read] }))
    expect(three.map(c => c.text).join('')).toContain('[[INBOX/1762000001/1]]')
    expect(p.requests).toHaveLength(3)
    expect(p.remaining).toBe(0)
  })

  it('fails when a request does not match expect', async () => {
    const p = createAiFakeProvider({ script: 'answer-with-citation', dir: DIR, uidValidity })
    await expect(collect(p.chat({ messages: [{ role: 'user', content: 'something else' }], tools: [{}] }))).rejects.toThrow(/contain "Northwind"/)
  })

  it('checks tools, model, notContains and toolResult', async () => {
    const script = {
      name: 'checks', doc: 'Expectations.', calls: [
        { expect: { tools: false, model: 'a/b' }, chunks: [] },
        { expect: { notContains: ['secret'] }, chunks: [] },
        { expect: { toolResult: 'search' }, chunks: [] }
      ]
    }
    const p = createAiFakeProvider({ script })
    await expect(collect(p.chat({ model: 'a/b', messages: [], tools: [{}] }))).rejects.toThrow(/no tools/)
    await expect(collect(p.chat({ messages: [{ role: 'user', content: 'a secret' }] }))).rejects.toThrow(/not to contain/)
    await expect(collect(p.chat({ messages: [{ role: 'tool', content: '{"tool":"read_message"}' }] }))).rejects.toThrow(/search result/)
  })

  it('fails when the script runs out', async () => {
    const p = createAiFakeProvider({ script: { name: 'one', doc: 'One call.', calls: [{ chunks: [{ type: 'done', finish: 'stop' }] }] } })
    await collect(p.chat({ messages: [] }))
    await expect(collect(p.chat({ messages: [] }))).rejects.toThrow(/ran out of calls/)
  })

  it('throws the scripted error as a BoomailError', async () => {
    const p = createAiFakeProvider({ script: 'errors', dir: DIR })
    await expect(collect(p.chat({ messages: [] }))).rejects.toMatchObject({ name: 'BoomailError', code: 'AI_CREDIT' })
  })

  it('passes raw arguments through (bad JSON)', async () => {
    const p = createAiFakeProvider({ script: 'bad-args', dir: DIR })
    const chunks = await collect(p.chat({ messages: [] }))
    expect(chunks[0].arguments).toBe('{"ref": "INBOX/1/')
  })

  it('honours the abort signal while it waits', async () => {
    const p = createAiFakeProvider({ script: 'slow', dir: DIR })
    const ac = new AbortController()
    const seen = []
    setTimeout(() => ac.abort('user'), 50)
    const t0 = Date.now()
    const err = await (async () => { for await (const c of p.chat({ messages: [], signal: ac.signal })) seen.push(c) })().catch(e => e)
    expect(err.name).toBe('AbortError')
    expect(seen).toEqual([{ type: 'text', text: 'Let me think' }])
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('answers checkKey and listModels from the script or defaults', async () => {
    const p = createAiFakeProvider({ script: 'slow', dir: DIR })
    expect((await p.checkKey('k')).ok).toBe(true)
    const models = await p.listModels('k')
    expect(models.map(m => m.id)).toEqual(['meta/muse-ember', 'openai/gpt-6.2-sol', 'anthropic/claude-opus-5.5'])
    for (const m of models) expect(check(providerModel, m).ok).toBe(true)
  })

  it('refuses bad script names and bad scripts', () => {
    expect(() => loadAiFakeScript(DIR, '../x')).toThrow(/Bad fake script name/)
    expect(() => createAiFakeProvider({ script: { name: 'x', calls: [] } })).toThrow(/not valid/)
  })
})

describe('provider factory', () => {
  it('checks the interface', () => {
    expect(() => checkAiProvider({ id: 'x', checkKey() {}, listModels() {} })).toThrow(/missing chat/)
    expect(() => checkAiProvider({ checkKey() {}, listModels() {}, chat() {} })).toThrow(/missing id/)
  })

  it('makes the fake from the run-time config', () => {
    const p = createAiProvider({ provider: 'fake', fakeScripts: DIR, fakeScript: 'slow' })
    expect(p.id).toBe('fake')
    expect(p.name).toBe('slow')
    expect(createAiProvider({ provider: 'fake', fakeScripts: DIR }, { script: 'compact' }).name).toBe('compact')
  })

  it('makes OpenRouter from the site, with the configured URL', async () => {
    const calls = []
    const fetch = async url => { calls.push(url); return new Response('{"data":[]}', { status: 200 }) }
    const p = createAiProvider({ openrouterUrl: 'https://or.test/v1' }, { site: { provider: 'openrouter' }, fetch })
    expect(p.id).toBe('openrouter')
    await p.listModels('k')
    expect(calls).toEqual(['https://or.test/v1/models'])
  })

  it('refuses an unknown provider', () => {
    expect(() => createAiProvider({ provider: 'nope' })).toThrow(expect.objectContaining({ code: 'AI_PROVIDER' }))
  })

  it('binds the key and defaults, and reports usage', async () => {
    const seen = []
    const p = {
      id: 'x', checkKey() {}, listModels: async key => [{ key }],
      async * chat(o) { seen.push(o); yield { type: 'usage', promptTokens: 1, completionTokens: 2, cost: 0.1 } }
    }
    const usage = []
    const b = bindAiProvider(p, 'K', { model: 'a/b', effort: 'low' }, (c, m) => usage.push([c.promptTokens, m]))
    await collect(b.chat({ messages: [] }))
    expect(seen[0]).toMatchObject({ key: 'K', model: 'a/b', effort: 'low' })
    expect(usage).toEqual([[1, 'a/b']])
    expect(await b.listModels()).toEqual([{ key: 'K' }])
  })
})
