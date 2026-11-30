// The API client's streaming methods (ai.chat): fetch, the SSE frame
// parser, checked events, errors and abort.
import { describe, it, expect, vi } from 'vitest'
import { createApiClient, readEvents, parseFrame } from '../lib/api-client.js'
import { STREAM_METHODS } from '#shared/plugins.js'

const enc = new TextEncoder()

// A Response whose body sends chunks one by one; hold: keep it open after.
function sseResponse(chunks, { hold = false, status = 200 } = {}) {
  let cancelled = false
  const body = new ReadableStream({
    async pull(c) {
      if (chunks.length) return c.enqueue(enc.encode(chunks.shift()))
      if (!hold) return c.close()
      await new Promise(() => {})
    },
    cancel() { cancelled = true }
  })
  const res = new Response(body, { status, headers: { 'content-type': 'text/event-stream' } })
  Object.defineProperty(res, 'cancelled', { get: () => cancelled })
  return res
}

function client(respond) {
  const calls = []
  const fetch = vi.fn(async (url, init) => { calls.push({ url, init }); return respond(url, init) })
  const onUnauthorized = vi.fn()
  return { api: createApiClient({ baseURL: '/boomail/', fetch, onUnauthorized, XMLHttpRequest: null }), calls, fetch, onUnauthorized }
}

const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
const body = { chatId: 'c1', text: 'Summarize this' }

describe('streaming API methods', () => {
  it('there is one for every stream endpoint', () => {
    const { api } = client(() => sseResponse([]))
    for (const id of Object.keys(STREAM_METHODS)) {
      const [mod, name] = id.split('.')
      expect(api[mod][name], id).toBeTypeOf('function')
    }
    expect(api.notify.events).toBeUndefined()
  })

  it('posts the checked body and calls onEvent for each event', async () => {
    const { api, calls } = client(() => sseResponse([
      ': ping\n\n',
      frame('text', { delta: 'Hello' }),
      'event: text\nda', 'ta: {"delta":" world"}\n', '\n',
      frame('usage', { model: 'meta/muse-ember', promptTokens: 10, completionTokens: 2, cost: 0.0001 }),
      frame('done', { model: 'meta/muse-ember', effort: 'medium', promptTokens: 10, completionTokens: 2, cost: 0.0001, toolCalls: 0, refs: [] })
    ]))
    const got = []
    await api.ai.chat(body, { onEvent: (name, data) => got.push([name, data]) })
    expect(calls[0].url).toBe('/boomail/api/ai/chat')
    expect(calls[0].init).toMatchObject({ method: 'POST', credentials: 'same-origin' })
    expect(calls[0].init.headers).toMatchObject({ 'x-boomail': '1', accept: 'text/event-stream', 'content-type': 'application/json' })
    expect(JSON.parse(calls[0].init.body)).toMatchObject({ chatId: 'c1', text: 'Summarize this', action: 'send' })
    expect(got.map(g => g[0])).toEqual(['text', 'text', 'usage', 'done'])
    expect(got[1][1]).toEqual({ delta: ' world' })
  })

  it('checks the body before it goes out', async () => {
    const { api, fetch } = client(() => sseResponse([]))
    await expect(api.ai.chat({ chatId: '' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'chatId' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('an error status rejects with its code; 401 signs out', async () => {
    const json = (status, b) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
    const busy = client(() => json(409, { error: { code: 'AI_TURN_RUNNING', message: 'A turn is running.' } }))
    await expect(busy.api.ai.chat(body)).rejects.toMatchObject({ code: 'AI_TURN_RUNNING', status: 409 })
    const out = client(() => json(401, { error: { code: 'AUTH_REQUIRED', message: 'Please sign in.' } }))
    await expect(out.api.ai.chat(body)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
    expect(out.onUnauthorized).toHaveBeenCalled()
    const down = client(() => { throw new TypeError('Failed to fetch') })
    await expect(down.api.ai.chat(body)).rejects.toMatchObject({ code: 'INTERNAL' })
  })

  it('a bad or unknown event rejects with INTERNAL and closes the stream', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const bad of [frame('stopped', { reason: 'bored' }), frame('nope', {}), 'event: text\ndata: {not json\n\n']) {
      const res = sseResponse([frame('text', { delta: 'a' }), bad, frame('text', { delta: 'b' })], { hold: true })
      const { api } = client(() => res)
      const got = []
      await expect(api.ai.chat(body, { onEvent: n => got.push(n) })).rejects.toMatchObject({ code: 'INTERNAL' })
      expect(got).toEqual(['text'])
      expect(res.cancelled).toBe(true)
    }
    err.mockRestore()
  })

  it('aborting rejects with AbortError, cancels the body and sends no more events', async () => {
    const res = sseResponse([frame('text', { delta: 'one' })], { hold: true })
    const { api } = client(() => res)
    const ac = new AbortController()
    const got = []
    const p = api.ai.chat(body, { signal: ac.signal, onEvent: n => { got.push(n); ac.abort() } })
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(got).toEqual(['text'])
    expect(res.cancelled).toBe(true)
  })

  it('an abort before the response rejects with AbortError', async () => {
    const ac = new AbortController()
    ac.abort()
    const { api } = client((url, init) => {
      if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError')
      return sseResponse([])
    })
    await expect(api.ai.chat(body, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('an error thrown by onEvent rejects the call as it is and closes the stream', async () => {
    const res = sseResponse([frame('text', { delta: 'a' })], { hold: true })
    const { api } = client(() => res)
    await expect(api.ai.chat(body, { onEvent: () => { throw new Error('ui bug') } })).rejects.toThrow('ui bug')
    expect(res.cancelled).toBe(true)
  })

  it('a broken connection rejects with INTERNAL', async () => {
    let n = 0
    const broken = new Response(new ReadableStream({
      pull(c) { if (n++) c.error(new TypeError('network')); else c.enqueue(enc.encode(frame('text', { delta: 'a' }))) }
    }))
    const { api } = client(() => broken)
    const got = []
    await expect(api.ai.chat(body, { onEvent: name => got.push(name) })).rejects.toMatchObject({ code: 'INTERNAL', message: 'The connection to boomail was lost.' })
    expect(got).toEqual(['text'])
  })
})

describe('SSE parsing', () => {
  const reader = chunks => sseResponse(chunks).body.getReader()
  const all = async chunks => {
    const out = []
    await readEvents(reader(chunks), f => out.push(f))
    return out
  }

  it('frames split anywhere, CRLF and CR line ends, multi-line data', async () => {
    const text = 'event: a\r\ndata: 1\r\n\r\nevent: b\rdata: x\rdata: y\r\r: comment\n\nid: 7\nretry: 100\ndata: plain\n\n'
    const want = [{ event: 'a', data: '1' }, { event: 'b', data: 'x\ny' }, { event: 'message', data: 'plain' }]
    expect(await all([text])).toEqual(want)
    // One byte at a time, so a \r\n is split between chunks.
    expect(await all(text.split(''))).toEqual(want)
  })

  it('multibyte characters split between chunks', async () => {
    const bytes = enc.encode(frame('text', { delta: 'ä😀' }))
    const r = new Response(new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(new Uint8Array([b])); c.close() } })).body.getReader()
    const out = []
    await readEvents(r, f => out.push(f))
    expect(JSON.parse(out[0].data)).toEqual({ delta: 'ä😀' })
  })

  it('drops a frame cut off at the end', async () => {
    expect(await all([frame('a', 1), 'event: b\ndata: 2\n'])).toEqual([{ event: 'a', data: '1' }])
  })

  it('stops early when asked', async () => {
    const out = []
    await readEvents(reader([frame('a', 1) + frame('b', 2)]), f => out.push(f), () => out.length === 1)
    expect(out).toHaveLength(1)
  })

  it('parseFrame', () => {
    expect(parseFrame(': ping')).toBe(null)
    expect(parseFrame('event: x')).toBe(null)
    expect(parseFrame('data:no-space')).toEqual({ event: 'message', data: 'no-space' })
    expect(parseFrame('event: text\ndata:  two spaces')).toEqual({ event: 'text', data: ' two spaces' })
  })
})
