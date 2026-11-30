import { describe, it, expect, vi } from 'vitest'
import { check } from '#shared/schema.js'
import { CHUNKS, keyCheck, providerModel } from '#shared/ai-provider.js'
import { toolsForModel } from '#shared/ai-tools.js'
import keyFixture from '#test/fixtures/ai/openrouter/key.json'
import modelsFixture from '#test/fixtures/ai/openrouter/models.json'
import { createOpenRouterProvider, openRouterError, openRouterModel, openRouterEvents, OPENROUTER_LIMITS } from '../../server/lib/providers/openrouter.js'

const KEY = 'sk-or-v1-secret-test-key-0123456789'
const BASE = 'https://router.test/api/v1'

// A Response whose body streams the given text pieces.
function sse(pieces, { status = 200 } = {}) {
  const enc = new TextEncoder()
  const body = new ReadableStream({
    start(c) {
      for (const p of pieces) c.enqueue(enc.encode(p))
      c.close()
    }
  })
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } })
}
const frame = obj => `data: ${JSON.stringify(obj)}\n\n`
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } })

function stubFetch(answer) {
  const calls = []
  const fetch = vi.fn(async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined })
    return typeof answer === 'function' ? answer(url, init) : answer
  })
  return { fetch, calls }
}

async function collect(iter) {
  const out = []
  for await (const c of iter) out.push(c)
  return out
}

const STREAM = [
  ': OPENROUTER PROCESSING\n\n',
  frame({ id: 'gen-1', choices: [{ index: 0, delta: { role: 'assistant', content: 'Let me ' } }] }),
  // A frame split across reads, with CRLF line ends.
  'data: {"id":"gen-1","choices":[{"index":0,"delta":{"content":"look."}}]}\r',
  '\n\r\n',
  frame({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'search', arguments: '' } }] } }] }),
  frame({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"folder":"IN' } }] } }] }),
  frame({ choices: [{ index: 0, delta: { tool_calls: [{ index: 1, id: 'call_b', function: { name: 'list_folders', arguments: '{}' } }] } }] }),
  frame({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: 'BOX"}' } }] } }] }),
  frame({ choices: [{ index: 0, delta: { reasoning: 'hidden thoughts' }, finish_reason: 'tool_calls' }] }),
  frame({ choices: [], usage: { prompt_tokens: 2400, completion_tokens: 30, total_tokens: 2430, cost: 0.000255 } }),
  'data: [DONE]\n\n'
]

describe('openrouter chat', () => {
  it('sends data_collection deny, effort, usage and tools on every request', async () => {
    const { fetch, calls } = stubFetch(() => sse(STREAM))
    const p = createOpenRouterProvider({ baseUrl: BASE + '/', fetch })
    const tools = toolsForModel(['search', 'list_folders'])
    await collect(p.chat({ key: KEY, model: 'meta/muse-ember', effort: 'high', messages: [{ role: 'user', content: 'hi' }], tools }))
    expect(calls).toHaveLength(1)
    const { url, init, body } = calls[0]
    expect(url).toBe(`${BASE}/chat/completions`)
    expect(init.method).toBe('POST')
    expect(init.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(init.headers['content-type']).toBe('application/json')
    expect(body).toMatchObject({
      model: 'meta/muse-ember',
      stream: true,
      reasoning: { effort: 'high' },
      provider: { data_collection: 'deny' },
      usage: { include: true },
      messages: [{ role: 'user', content: 'hi' }]
    })
    expect(body.tools).toEqual(tools)
  })

  it('leaves out tools when none are offered', async () => {
    const { fetch, calls } = stubFetch(() => sse([frame({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }), 'data: [DONE]\n\n']))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    await collect(p.chat({ key: KEY, model: 'meta/muse-ember', effort: 'low', messages: [] }))
    expect(calls[0].body.tools).toBeUndefined()
    expect(calls[0].body.provider).toEqual({ data_collection: 'deny' })
  })

  it('streams text, assembles tool calls from deltas, then usage and done', async () => {
    const { fetch } = stubFetch(() => sse(STREAM))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    const chunks = await collect(p.chat({ key: KEY, model: 'meta/muse-ember', effort: 'medium', messages: [] }))
    expect(chunks).toEqual([
      { type: 'text', text: 'Let me ' },
      { type: 'text', text: 'look.' },
      { type: 'tool_call', id: 'call_a', name: 'search', arguments: '{"folder":"INBOX"}' },
      { type: 'tool_call', id: 'call_b', name: 'list_folders', arguments: '{}' },
      { type: 'usage', promptTokens: 2400, completionTokens: 30, cost: 0.000255 },
      { type: 'done', finish: 'tool_calls' }
    ])
    for (const c of chunks) expect(check(CHUNKS[c.type], c).ok).toBe(true)
  })

  it('reports usage with a null cost when the provider sends none', async () => {
    const { fetch } = stubFetch(() => sse([frame({ choices: [{ delta: { content: 'x' }, finish_reason: 'length' }] })]))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    const chunks = await collect(p.chat({ key: KEY, model: 'a/b', messages: [] }))
    expect(chunks.slice(-2)).toEqual([
      { type: 'usage', promptTokens: 0, completionTokens: 0, cost: null },
      { type: 'done', finish: 'length' }
    ])
  })

  it.each([
    [401, 'AI_KEY_INVALID'],
    [402, 'AI_CREDIT'],
    [429, 'AI_BUSY'],
    [500, 'AI_PROVIDER'],
    [502, 'AI_PROVIDER'],
    [503, 'AI_PROVIDER']
  ])('maps HTTP %i to %s', async (status, code) => {
    const { fetch } = stubFetch(() => json({ error: { code: status, message: `upstream said ${KEY}` } }, status))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    const err = await collect(p.chat({ key: KEY, model: 'a/b', messages: [] })).catch(e => e)
    expect(err).toMatchObject({ name: 'BoomailError', code })
    expect(err.message).not.toContain(KEY)
  })

  it('says why when no provider allows data_collection deny', async () => {
    const { fetch } = stubFetch(() => json({ error: { code: 404, message: 'No endpoints found matching your data policy (Paid model training)' } }, 404))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    const err = await collect(p.chat({ key: KEY, model: 'a/b', messages: [] })).catch(e => e)
    expect(err.code).toBe('AI_PROVIDER')
    expect(err.message).toMatch(/data_collection deny/)
  })

  it('maps an error inside the stream', async () => {
    const { fetch } = stubFetch(() => sse([
      frame({ choices: [{ delta: { content: 'Part' } }] }),
      frame({ error: { code: 429, message: 'Rate limited' }, choices: [{ delta: {}, finish_reason: 'error' }] })
    ]))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    const seen = []
    const err = await (async () => { for await (const c of p.chat({ key: KEY, model: 'a/b', messages: [] })) seen.push(c) })().catch(e => e)
    expect(seen).toEqual([{ type: 'text', text: 'Part' }])
    expect(err.code).toBe('AI_BUSY')
  })

  it('maps a network failure to AI_PROVIDER', async () => {
    const fetch = vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { code: 'ECONNREFUSED' }) })
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    await expect(collect(p.chat({ key: KEY, model: 'a/b', messages: [] }))).rejects.toMatchObject({ code: 'AI_PROVIDER' })
  })

  it('ends with an AbortError when the signal aborts mid-stream', async () => {
    const ac = new AbortController()
    const enc = new TextEncoder()
    const fetch = vi.fn(async (url, init) => new Response(new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(frame({ choices: [{ delta: { content: 'Hello' } }] })))
        init.signal.addEventListener('abort', () => c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })))
      }
    }), { status: 200 }))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    const seen = []
    const err = await (async () => {
      for await (const c of p.chat({ key: KEY, model: 'a/b', messages: [], signal: ac.signal })) {
        seen.push(c)
        ac.abort('user')
      }
    })().catch(e => e)
    expect(seen).toEqual([{ type: 'text', text: 'Hello' }])
    expect(err.name).toBe('AbortError')
  })

  it('never logs the key or the content', async () => {
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map(m => vi.spyOn(console, m).mockImplementation(() => {}))
    const { fetch } = stubFetch(() => sse(STREAM))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    await collect(p.chat({ key: KEY, model: 'a/b', messages: [{ role: 'user', content: 'private words' }] }))
    await collect(createOpenRouterProvider({ baseUrl: BASE, fetch: async () => json({}, 500) }).chat({ key: KEY, model: 'a/b', messages: [] })).catch(() => {})
    for (const s of spies) expect(s).not.toHaveBeenCalled()
  })
})

describe('openrouter key and models', () => {
  it('checks the key with GET /key', async () => {
    const { fetch, calls } = stubFetch(() => json(keyFixture))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    const r = await p.checkKey(KEY)
    expect(calls[0].url).toBe(`${BASE}/key`)
    expect(calls[0].init.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(r).toEqual({ ok: true, label: 'sk-or-v1-...abcd', limit: 20, usage: 3.42 })
    expect(check(keyCheck, r).ok).toBe(true)
  })

  it('answers ok: false for a refused key', async () => {
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch: async () => json({ error: { code: 401 } }, 401) })
    expect(await p.checkKey(KEY)).toEqual({ ok: false })
  })

  it('throws AI_BUSY from the key check when rate limited', async () => {
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch: async () => json({}, 429) })
    await expect(p.checkKey(KEY)).rejects.toMatchObject({ code: 'AI_BUSY' })
  })

  it('lists models with context length, prices per 1M tokens and tool support', async () => {
    const { fetch, calls } = stubFetch(() => json(modelsFixture))
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
    const list = await p.listModels(KEY)
    expect(calls[0].url).toBe(`${BASE}/models`)
    expect(list).toHaveLength(5)
    for (const m of list) expect(check(providerModel, m).ok).toBe(true)
    expect(list[0]).toEqual({ id: 'meta/muse-ember', name: 'Meta: Muse Ember', contextLength: 1000000, priceIn: 0.1, priceOut: 0.5, tools: true, reasoning: true })
    expect(list.find(m => m.id === 'openai/gpt-6.2-sol')).toMatchObject({ contextLength: 1050000, priceIn: 2, priceOut: 10 })
    expect(list.find(m => m.id === 'anthropic/claude-opus-5.5')).toMatchObject({ priceIn: 4, priceOut: 20, tools: true })
    expect(list.find(m => m.id === 'example/no-tools-1')).toMatchObject({ tools: false, reasoning: false, priceIn: 0, priceOut: 0 })
  })

  it('maps odd model entries safely', () => {
    expect(openRouterModel({ id: 'x/y', pricing: {}, top_provider: { context_length: 4096 } }))
      .toEqual({ id: 'x/y', name: 'x/y', contextLength: 4096, priceIn: null, priceOut: null, tools: false, reasoning: false })
  })

  it('maps status codes', () => {
    expect(openRouterError(401).code).toBe('AI_KEY_INVALID')
    expect(openRouterError(403).code).toBe('AI_PROVIDER')
    expect(openRouterError(408).code).toBe('AI_PROVIDER')
  })
})

describe('openrouter limits', () => {
  // A fetch that never answers until its signal aborts.
  const hanging = () => vi.fn((url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
  }))

  it('times out checkKey and listModels after 10 s', async () => {
    vi.useFakeTimers()
    try {
      const p = createOpenRouterProvider({ baseUrl: BASE, fetch: hanging() })
      const a = p.checkKey(KEY).catch(e => e)
      const b = p.listModels(KEY).catch(e => e)
      await vi.advanceTimersByTimeAsync(OPENROUTER_LIMITS.infoMs + 1)
      expect(await a).toMatchObject({ code: 'AI_PROVIDER', detail: { timeout: true } })
      expect(await b).toMatchObject({ code: 'AI_PROVIDER', detail: { timeout: true } })
      expect(OPENROUTER_LIMITS.infoMs).toBe(10000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('listModels stops with the caller\'s signal', async () => {
    const ac = new AbortController()
    const p = createOpenRouterProvider({ baseUrl: BASE, fetch: hanging() })
    const r = p.listModels(KEY, { signal: ac.signal }).catch(e => e)
    ac.abort('user')
    expect((await r).name).toBe('AbortError')
  })

  it('times out a chat whose headers do not come', async () => {
    vi.useFakeTimers()
    try {
      const p = createOpenRouterProvider({ baseUrl: BASE, fetch: hanging() })
      const r = collect(p.chat({ key: KEY, model: 'a/b', messages: [] })).catch(e => e)
      await vi.advanceTimersByTimeAsync(OPENROUTER_LIMITS.headersMs + 1)
      expect(await r).toMatchObject({ code: 'AI_PROVIDER', detail: { timeout: true } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not time out a long stream once the headers came', async () => {
    vi.useFakeTimers()
    try {
      const enc = new TextEncoder()
      let ctrl
      const fetch = async () => new Response(new ReadableStream({ start(c) { ctrl = c } }), { status: 200 })
      const p = createOpenRouterProvider({ baseUrl: BASE, fetch })
      const r = collect(p.chat({ key: KEY, model: 'a/b', messages: [] }))
      await vi.advanceTimersByTimeAsync(OPENROUTER_LIMITS.headersMs * 2)
      ctrl.enqueue(enc.encode(frame({ choices: [{ delta: { content: 'late' }, finish_reason: 'stop' }] })))
      ctrl.close()
      expect((await r)[0]).toEqual({ type: 'text', text: 'late' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends no Authorization header without a key', async () => {
    const { fetch, calls } = stubFetch(() => json(modelsFixture))
    await createOpenRouterProvider({ baseUrl: BASE, fetch }).listModels(null)
    expect(calls[0].init.headers.authorization).toBeUndefined()
    expect(calls[0].init.headers['x-title']).toBe('boomail')
  })

  it('refuses an unfinished SSE event over the cap', async () => {
    const big = 'data: ' + 'x'.repeat(2000) + '\n'
    const body = new Response([big, big, big].join('')).body
    const err = await collect(openRouterEvents(body, undefined, 3000)).catch(e => e)
    expect(err).toMatchObject({ code: 'AI_PROVIDER' })
  })

  it('refuses tool call arguments over the cap', async () => {
    const piece = 'a'.repeat(1024 * 1024)
    const frames = Array.from({ length: 5 }, (_, i) => frame({ choices: [{ delta: { tool_calls: [{ index: 0, ...(i ? {} : { id: 'c', function: { name: 'search' } }), function: { ...(i ? {} : { name: 'search' }), arguments: piece } }] } }] }))
    const { fetch } = stubFetch(() => sse(frames))
    const err = await collect(createOpenRouterProvider({ baseUrl: BASE, fetch }).chat({ key: KEY, model: 'a/b', messages: [] })).catch(e => e)
    expect(err).toMatchObject({ code: 'AI_PROVIDER' })
  })
})

