// The OpenRouter adapter (plan #ai-provider). OpenRouter speaks the OpenAI
// chat-completions format. Every chat request sends:
//   stream: true                          read as server-sent events
//   reasoning: { effort }                 models without reasoning ignore it
//   provider: { data_collection: 'deny' } no provider that keeps or trains on prompts
//   usage: { include: true }              tokens and cost in the last chunk
// Tool calls arrive as deltas and leave here whole (CHUNKS in
// shared/ai-provider.js). HTTP errors map to AI_* codes. Nothing here logs:
// not the key, not the prompts, not the answers.

import { BoomailError } from '#shared/errors.js'

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1'
export const OPENROUTER_LIMITS = Object.freeze({
  infoMs: 10000, // checkKey and listModels, whole request
  headersMs: 60000, // chat: until the response headers arrive
  streamBytes: 4 * 1024 * 1024, // one unfinished SSE event
  argumentBytes: 4 * 1024 * 1024, // all tool call arguments of one answer
  toolCalls: 128
})

const MESSAGES = {
  AI_KEY_INVALID: 'The OpenRouter key was refused.',
  AI_CREDIT: 'Out of OpenRouter credit.',
  AI_BUSY: 'Provider busy, try again.',
  AI_PROVIDER: 'The AI provider failed. Try again later.',
  TIMEOUT: 'The AI provider did not answer in time. Try again.',
  TOO_BIG: 'The AI provider sent too much at once.',
  DATA_POLICY: 'No provider for this model allows data_collection deny. Pick another model.'
}

// An HTTP status (or the numeric code of a mid-stream error) -> BoomailError.
// The provider's own text is never passed on; only the data-policy refusal
// is recognised, so the user learns why the model is refused.
export function openRouterError(status, text = '') {
  const policy = /data[ _]?(policy|collection)/i.test(String(text))
  let code = 'AI_PROVIDER'
  if (status === 401) code = 'AI_KEY_INVALID'
  else if (status === 402) code = 'AI_CREDIT'
  else if (status === 429) code = 'AI_BUSY'
  const message = code === 'AI_PROVIDER' && policy ? MESSAGES.DATA_POLICY : MESSAGES[code]
  return new BoomailError(code, message, { detail: { status } })
}

const abortError = signal => {
  const e = new Error(typeof signal?.reason === 'string' ? `Aborted: ${signal.reason}` : 'Aborted')
  e.name = 'AbortError'
  return e
}

// Reads text/event-stream data payloads. Comments (": OPENROUTER PROCESSING")
// are skipped; "[DONE]" ends the stream.
export async function * openRouterEvents(body, signal, maxBytes = OPENROUTER_LIMITS.streamBytes) {
  const reader = body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let data = []
  let size = 0
  const tooBig = () => new BoomailError('AI_PROVIDER', MESSAGES.TOO_BIG, { detail: { stream: 'too big' } })
  try {
    for (;;) {
      if (signal?.aborted) throw abortError(signal)
      const { done, value } = await reader.read()
      if (value) buf += dec.decode(value, { stream: true })
      if (done) buf += '\n\n'
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '')
        buf = buf.slice(i + 1)
        if (line === '') {
          if (data.length) {
            const payload = data.join('\n')
            data = []
            size = 0
            if (payload.trim() === '[DONE]') return
            yield payload
          }
        } else if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''))
          size += line.length
        }
        // Comments and other fields (event, id, retry) are ignored.
        if (size > maxBytes) throw tooBig()
      }
      if (buf.length + size > maxBytes) throw tooBig()
      if (done) return
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

const FINISH = { stop: 'stop', tool_calls: 'tool_calls', length: 'length', error: 'error' }

const int = v => (Number.isFinite(v) && v >= 0 ? Math.round(v) : 0)
const usd = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
// "0.0000001" USD per token -> 0.1 USD per 1M tokens.
const perMillion = v => {
  const n = Number(v)
  return v !== undefined && v !== null && v !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1e6) / 1e6 : null
}

// One entry of GET /models -> a providerModel.
export function openRouterModel(m) {
  const params = Array.isArray(m?.supported_parameters) ? m.supported_parameters : []
  const ctx = Number.isInteger(m?.context_length) ? m.context_length : m?.top_provider?.context_length
  return {
    id: String(m.id),
    name: String(m.name ?? m.id).slice(0, 200),
    contextLength: Number.isInteger(ctx) && ctx > 0 ? ctx : null,
    priceIn: perMillion(m?.pricing?.prompt),
    priceOut: perMillion(m?.pricing?.completion),
    tools: params.includes('tools'),
    reasoning: params.includes('reasoning')
  }
}

// options: { baseUrl, fetch, dataCollection ('deny'), title }
export function createOpenRouterProvider({ baseUrl = OPENROUTER_URL, fetch: doFetch = globalThis.fetch, dataCollection = 'deny', title = 'boomail' } = {}) {
  const base = String(baseUrl).replace(/\/+$/, '')
  const headers = key => (key ? { authorization: `Bearer ${key}`, 'x-title': title } : { 'x-title': title })
  const timeoutError = () => new BoomailError('AI_PROVIDER', MESSAGES.TIMEOUT, { detail: { timeout: true } })

  // fetch with the caller's signal and a timer. Until done() is called the
  // timer may abort the request (timeoutError); the caller's abort is an
  // AbortError. Returns { res, done(), fail(error) }.
  async function request(path, key, init = {}, ms) {
    const timer = new AbortController()
    const t = setTimeout(() => timer.abort('timeout'), ms)
    const signal = init.signal ? AbortSignal.any([init.signal, timer.signal]) : timer.signal
    const done = () => clearTimeout(t)
    const fail = e => {
      done()
      if (init.signal?.aborted) return abortError(init.signal)
      if (timer.signal.aborted) return timeoutError()
      if (e?.name === 'AbortError') return abortError(init.signal)
      return e
    }
    let res
    try {
      res = await doFetch(`${base}${path}`, { ...init, signal, headers: { ...headers(key), ...init.headers } })
    } catch (e) {
      const f = fail(e)
      throw f === e ? new BoomailError('AI_PROVIDER', 'Cannot reach the AI provider.', { detail: { network: e?.code || e?.name } }) : f
    }
    if (!res.ok) {
      let text = ''
      try { text = await res.text() } catch { /* no body */ }
      done()
      throw openRouterError(res.status, text)
    }
    return { res, done, fail }
  }

  // A GET answering JSON, within OPENROUTER_LIMITS.infoMs.
  async function getJson(path, key, signal) {
    const r = await request(path, key, { method: 'GET', signal }, OPENROUTER_LIMITS.infoMs)
    try {
      return await r.res.json()
    } catch (e) {
      const f = r.fail(e)
      throw f === e ? new BoomailError('AI_PROVIDER', MESSAGES.AI_PROVIDER, { detail: { json: 'bad' } }) : f
    } finally {
      r.done()
    }
  }

  return {
    id: 'openrouter',

    // GET /key: the key's label, limit and usage in USD. A refused key is
    // { ok: false }, not an error.
    async checkKey(key, { signal } = {}) {
      try {
        const d = (await getJson('/key', key, signal))?.data || {}
        return {
          ok: true,
          label: typeof d.label === 'string' ? d.label.slice(0, 200) : null,
          limit: usd(d.limit),
          usage: usd(d.usage)
        }
      } catch (e) {
        if (e?.code === 'AI_KEY_INVALID' || e?.detail?.status === 403) return { ok: false }
        throw e
      }
    },

    // GET /models: every model with its context length, prices and whether
    // it takes tools and an effort.
    async listModels(key, { signal } = {}) {
      const list = (await getJson('/models', key, signal))?.data
      if (!Array.isArray(list)) throw new BoomailError('AI_PROVIDER', MESSAGES.AI_PROVIDER, { detail: { models: 'no data' } })
      return list.filter(m => m && typeof m.id === 'string' && m.id).map(openRouterModel)
    },

    async * chat({ key, model, effort, messages, tools, signal }) {
      const body = {
        model,
        messages,
        stream: true,
        provider: { data_collection: dataCollection },
        usage: { include: true }
      }
      if (effort) body.reasoning = { effort }
      if (tools?.length) body.tools = tools
      const r = await request('/chat/completions', key, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal
      }, OPENROUTER_LIMITS.headersMs)
      r.done() // the headers came; the stream may take as long as the model needs
      const res = r.res
      if (!res.body) throw new BoomailError('AI_PROVIDER', MESSAGES.AI_PROVIDER, { detail: { body: 'empty' } })

      const calls = [] // by index: { id, name, arguments }
      let argBytes = 0
      let usage = null
      let finish = null
      try {
        for await (const payload of openRouterEvents(res.body, signal)) {
          let j
          try { j = JSON.parse(payload) } catch { continue }
          if (j?.error) throw openRouterError(Number(j.error.code) || 502, j.error.message)
          if (j?.usage) usage = j.usage
          const choice = Array.isArray(j?.choices) ? j.choices[0] : null
          if (!choice) continue
          const delta = choice.delta || {}
          if (typeof delta.content === 'string' && delta.content) yield { type: 'text', text: delta.content }
          for (const tc of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
            const i = Number.isInteger(tc.index) && tc.index >= 0 ? tc.index : calls.length
            if (i >= OPENROUTER_LIMITS.toolCalls) throw new BoomailError('AI_PROVIDER', MESSAGES.TOO_BIG, { detail: { toolCalls: i } })
            const c = calls[i] || (calls[i] = { id: '', name: '', arguments: '' })
            if (tc.id) c.id = String(tc.id)
            if (tc.function?.name && c.name.length < 200) c.name += String(tc.function.name)
            if (typeof tc.function?.arguments === 'string') {
              argBytes += tc.function.arguments.length
              if (argBytes > OPENROUTER_LIMITS.argumentBytes) throw new BoomailError('AI_PROVIDER', MESSAGES.TOO_BIG, { detail: { arguments: 'too big' } })
              c.arguments += tc.function.arguments
            }
          }
          if (choice.finish_reason) finish = choice.finish_reason
        }
      } catch (e) {
        if (signal?.aborted || e?.name === 'AbortError') throw abortError(signal)
        throw e
      }
      if (signal?.aborted) throw abortError(signal)
      if (finish === 'error') throw new BoomailError('AI_PROVIDER', MESSAGES.AI_PROVIDER, { detail: { finish } })

      const whole = calls.filter(c => c && c.name)
      whole.forEach((c, i) => {
        if (!c.id) c.id = `call_${i + 1}`
      })
      for (const c of whole) yield { type: 'tool_call', id: c.id.slice(0, 200), name: c.name.slice(0, 100), arguments: c.arguments }
      yield {
        type: 'usage',
        promptTokens: int(usage?.prompt_tokens),
        completionTokens: int(usage?.completion_tokens),
        cost: usd(usage?.cost)
      }
      yield { type: 'done', finish: whole.length ? 'tool_calls' : (FINISH[finish] || 'stop') }
    }
  }
}
