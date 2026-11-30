// The scripted fake provider (shared/ai-provider.js, test/fixtures/ai/README.md).
// It plays one script: each chat() call takes the next entry of calls,
// checks expect against the request, and yields the chunks. A script that
// runs out, or a request that does not match expect, throws a plain Error
// (a test failure, never a BoomailError the pane would show as normal).
//
//   createAiFakeProvider({ script, dir, uidValidity })
//     script        a script object, or a script name to load from dir
//     dir           the scripts directory (runtime config ai.fakeScripts)
//     uidValidity   async folder -> number, for {{ref:<folder>:<uid>}}
//                   (the loop passes ctx.mailStore.status(folder).uidValidity)
// provider.requests lists what each call received, for tests.

import { readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { check } from '#shared/schema.js'
import { fakeScript } from '#shared/ai-provider.js'
import { BoomailError } from '#shared/errors.js'
import { DEFAULT_MODELS } from '#shared/ai-site.js'
import { formatRef } from '#shared/ai-tools.js'

export const FAKE_DEFAULT_MODELS = Object.freeze([
  { id: 'meta/muse-ember', name: 'Meta: Muse Ember', contextLength: 1000000, priceIn: 0.1, priceOut: 0.5, tools: true, reasoning: true },
  { id: 'openai/gpt-6.2-sol', name: 'OpenAI: GPT-6.2 Sol', contextLength: 1050000, priceIn: 2, priceOut: 10, tools: true, reasoning: true },
  { id: 'anthropic/claude-opus-5.5', name: 'Anthropic: Claude Opus 5.5', contextLength: 1000000, priceIn: 4, priceOut: 20, tools: true, reasoning: true }
].filter(m => DEFAULT_MODELS.some(d => d.id === m.id)))

const NAME = /^[a-z0-9-]+$/

export function loadAiFakeScript(dir, name) {
  if (!NAME.test(String(name || ''))) throw new Error(`Bad fake script name ${JSON.stringify(name)}.`)
  const root = isAbsolute(dir || '') ? dir : resolve(process.cwd(), dir || 'test/fixtures/ai/providers')
  const doc = JSON.parse(readFileSync(join(root, `${name}.json`), 'utf8'))
  return checkScript(doc)
}

function checkScript(doc) {
  const r = check(fakeScript, doc)
  if (!r.ok) throw new Error(`Fake script ${doc?.name || '?'} is not valid: ${r.errors.map(e => `${e.path || '(root)'} ${e.message}`).join('; ')}`)
  return r.value
}

const abortError = signal => {
  const e = new Error(typeof signal?.reason === 'string' ? `Aborted: ${signal.reason}` : 'Aborted')
  e.name = 'AbortError'
  return e
}

function sleep(ms, signal) {
  return new Promise((ok, fail) => {
    if (signal?.aborted) return fail(abortError(signal))
    const done = () => { signal?.removeEventListener('abort', stop); ok() }
    const stop = () => { clearTimeout(t); fail(abortError(signal)) }
    const t = setTimeout(done, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })
}

// All the text of the messages: contents and tool call arguments.
function messagesText(messages) {
  return (messages || []).map(m => [
    typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
    ...(m.tool_calls || []).map(c => `${c.function?.name} ${c.function?.arguments}`)
  ].join('\n')).join('\n')
}

function toolOf(message) {
  if (message?.role !== 'tool') return null
  try { return JSON.parse(message.content).tool ?? null } catch { return null }
}

export function createAiFakeProvider({ script, dir, uidValidity } = {}) {
  const doc = typeof script === 'string' ? loadAiFakeScript(dir, script) : checkScript(script)
  const requests = []
  const validity = new Map()
  let next = 0

  async function refs(text) {
    const found = [...String(text).matchAll(/\{\{ref:(.+?):(\d+)\}\}/g)]
    let out = String(text)
    for (const [all, folder, uid] of found) {
      if (!validity.has(folder)) {
        if (typeof uidValidity !== 'function') throw new Error(`Fake script ${doc.name} needs uidValidity for ${all}.`)
        validity.set(folder, await uidValidity(folder))
      }
      out = out.replace(all, formatRef({ folder, uidValidity: validity.get(folder), uid: Number(uid) }))
    }
    return out
  }

  async function deepRefs(v) {
    if (typeof v === 'string') return refs(v)
    if (Array.isArray(v)) return Promise.all(v.map(deepRefs))
    if (v && typeof v === 'object') {
      const out = {}
      for (const [k, x] of Object.entries(v)) out[k] = await deepRefs(x)
      return out
    }
    return v
  }

  function expectations(call, n, { model, messages, tools }) {
    const e = call.expect
    if (!e) return
    const fail = what => { throw new Error(`Fake script ${doc.name}, call ${n}: ${what}`) }
    const last = messages[messages.length - 1]
    const text = messagesText(messages)
    if (e.model !== undefined && e.model !== model) fail(`expected model ${e.model}, got ${model}`)
    if (e.lastRole !== undefined && last?.role !== e.lastRole) fail(`expected the last message from ${e.lastRole}, got ${last?.role}`)
    for (const c of e.contains || []) if (!text.includes(c)) fail(`expected the messages to contain ${JSON.stringify(c)}`)
    for (const c of e.notContains || []) if (text.includes(c)) fail(`expected the messages not to contain ${JSON.stringify(c)}`)
    if (e.toolResult !== undefined && toolOf(last) !== e.toolResult) fail(`expected the last message to be the ${e.toolResult} result`)
    if (e.tools !== undefined && !!tools?.length !== e.tools) fail(e.tools ? 'expected tools to be offered' : 'expected no tools')
  }

  return {
    id: 'fake',
    name: doc.name,
    requests,
    get remaining() { return doc.calls.length - next },

    async checkKey() {
      return doc.key ? { ok: doc.key.ok, label: doc.key.label ?? null, limit: doc.key.limit ?? null, usage: doc.key.usage ?? null } : { ok: true, label: 'fake' }
    },

    async listModels() {
      return (doc.models || FAKE_DEFAULT_MODELS).map(m => ({ ...m }))
    },

    async * chat({ model, effort, messages, tools, signal } = {}) {
      const n = next + 1
      const call = doc.calls[next++]
      if (!call) throw new Error(`Fake script ${doc.name} ran out of calls (call ${n}).`)
      requests.push({ model, effort, messages: structuredClone(messages), tools: tools ? tools.map(t => t.function?.name) : [] })
      expectations(call, n, { model, messages: messages || [], tools })
      for (const c of call.chunks) {
        if (signal?.aborted) throw abortError(signal)
        if (c.type === 'wait') { await sleep(c.ms, signal); continue }
        if (c.type === 'text') yield { type: 'text', text: await refs(c.text) }
        else if (c.type === 'tool_call') {
          const args = c.args !== undefined ? JSON.stringify(await deepRefs(c.args)) : await refs(c.arguments ?? '')
          yield { type: 'tool_call', id: c.id, name: c.name, arguments: args }
        } else yield { ...c }
      }
      if (signal?.aborted) throw abortError(signal)
      if (call.error) throw new BoomailError(call.error.code, call.error.message)
    }
  }
}
