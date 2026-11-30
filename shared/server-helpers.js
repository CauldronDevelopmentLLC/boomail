// The server helpers that core gives feature routes. Nitro auto-imports them
// from layers/core/server/utils/, so route files call them without imports.
//
//   defineApiRoute(endpoint, handler)
//     Wraps an h3 handler for one endpoint from shared/api. In order it:
//     rejects a state-changing request without X-Boomail: 1 (CSRF), gets the
//     session (AUTH_REQUIRED, except auth.login), checks params, query and
//     body (BAD_REQUEST with field), calls
//       handler({ event, session, params, query, body })
//     checks the result against endpoint.response (a mismatch is INTERNAL and
//     logged), sends 204 for responseType 'none', and turns a BoomailError
//     into its status and { error: { code, message, field, info } }.
//     Example: layers/mail/server/api/messages.get.js
//       import { list } from '#shared/api/mail.js'
//       export default defineApiRoute(list, async ({ event, query }) => {
//         return useMailStore(event).listMessages(query.folder, query) ...
//       })
//
//   useSession(event) -> { id, user, createdAt, lastSeen }
//     user is the lowercase login. Throws AUTH_REQUIRED when there is no
//     session or it is older than 8 h idle. Never exposes the password.
//
//   useMailStore(event) -> MailStore      (shared/adapters.js, MAIL_STORE)
//   useSubmitter(event) -> Submitter      (SUBMITTER)
//   useSieve(event)     -> SieveStore     (SIEVE_STORE)
//     The adapter for the session's user. Real or fake by BOOMAIL_BACKEND.
//     Throws AUTH_REQUIRED without a session. Core opens, reuses and closes
//     connections; routes never call close().
//
//   usePrefs(event, section) -> { get(): value, set(value): Promise<value> }
//     One prefs section (shared/prefs/) for the session's user. get returns
//     a copy with defaults filled in. set checks the section schema
//     (BAD_REQUEST with field) and writes the file atomically.
//
//   useUploads(event) -> { add(file), get(id), remove(id), list() }
//     Temp uploads for the session (compose). file is { name, type, data: Uint8Array }.
//     get returns { id, name, size, type, data } or throws NOT_FOUND.
//
// Phase 4 (AI assistant, plan #ai):
//
//   defineStreamRoute(endpoint, handler)
//     For a streaming endpoint (responseType 'sse' with events, such as
//     ai.chat). The same CSRF, session, params, query and body checks as
//     defineApiRoute; a failed check answers its status and error body as
//     JSON. Then it answers 200 text/event-stream and calls
//       handler({ event, session, params, query, body, emit, signal })
//     emit(name, data) checks data against endpoint.events[name] (a bad
//     event throws: a bug) and sends one frame; it returns false once the
//     stream is closed. signal aborts with reason 'closed' when the client
//     closes the request. The stream ends when the handler returns. A thrown
//     error, unless the signal already aborted, is sent as an error event
//     { code, message } (INTERNAL is logged). A ": ping" comment goes out
//     every 25 s so proxies keep the stream open.
//     Example: layers/ai/server/api/ai/chat.post.js
//       import { chat } from '#shared/api/ai.js'
//       export default defineStreamRoute(chat, async ({ event, body, emit, signal }) => {
//         emit('text', { delta: 'Hello' }) ...
//       })
//
//   useAiStore(event) -> AiStore           (shared/ai-store.js)
//     The session user's AI key, memory files and usage. Throws
//     AUTH_REQUIRED without a session.
//
//   useAiSite(event) -> { site, enabled, value }
//     site: /etc/boomail/ai.json turns AI on for the site (Options › AI shows).
//     enabled: also on in the user's prefs with a key saved (the pane shows).
//     value: the checked ai.json (shared/ai-site.js); when the site is off,
//     the defaults with enabled: false. Throws AUTH_REQUIRED without a session.
//
//   onSessionEnd(session, fn(reason)) -> off()
//     fn runs once when the session ends: reason 'signout', 'expired' or
//     'restart' (server shutdown). The AI loop uses it to abort a running
//     turn or job. Call off() when the turn ends.
//
// Tests: createServerStubs() returns the same helpers backed by stub
// adapters, so feature routes run in Vitest without core. test/setup.js puts
// them on globalThis when core does not define them yet.

import * as s from './schema.js'
import { BoomailError, isBoomailError } from './errors.js'
import { MAIL_STORE, SUBMITTER, SIEVE_STORE } from './adapters.js'
import { SECTIONS, defaultPrefs, prefs as prefsSchema } from './prefs/index.js'
import { STATE_HEADER } from './api/common.js'
import { PING_SECONDS } from './events.js'
import { CHAT_EVENTS } from './api/ai.js'
import { readOnlyMailStore } from './ai-tools.js'
import { siteDefaults, site as siteSchema } from './ai-site.js'
import {
  MEMORY_SCOPES, memoryFile, checkMemoryText, last4, usageLine, monthId,
  MAX_CHAT_BYTES, chatSummary, checkChatId, cleanChatTitle, searchTerms, chatMatches, chatSnippet
} from './ai-store.js'

export const HELPERS = Object.freeze(['defineApiRoute', 'useSession', 'useMailStore', 'useSubmitter', 'useSieve', 'usePrefs', 'useUploads', 'checkLogin', 'updateSessionPassword', 'noteSent',
  'defineStreamRoute', 'useAiStore', 'onSessionEnd', 'useAiSite'])

export const SESSION_END_REASONS = Object.freeze(['signout', 'expired', 'restart'])

// useSession(event, { touch = true }): touch false checks the session without
// moving lastSeen (the SSE stream uses it, so an open tab still times out).
// checkLogin({ user, password }) -> Promise<boolean>: a fresh login through the
// MailStore factory (real or fake), closed at once. false on AUTH_FAILED,
// throws MAIL_SERVER otherwise.
// updateSessionPassword(event, password): replaces the session's encrypted
// password after a password change.

export const SESSION = s.object({
  id: s.string({ min: 1 }),
  user: s.email(),
  createdAt: s.number({ int: true, min: 0 }),
  lastSeen: s.number({ int: true, min: 0 })
})

const PUBLIC = new Set(['auth.login'])

// Builds defineApiRoute from request accessors, so core can pass h3's and
// tests can pass their own. io: { getQuery(event), readBody(event),
// getRouterParams(event), getHeader(event, name), setResponseStatus(event, code),
// useSession(event), log?(message, error) }
export function makeDefineApiRoute(io) {
  return function defineApiRoute(endpoint, handler) {
    if (!endpoint || !endpoint.id) throw new Error('defineApiRoute needs an endpoint from shared/api.')
    return async event => {
      try {
        const result = await handler(await checkRequest(io, endpoint, event))
        if (endpoint.responseType === 'none') {
          io.setResponseStatus(event, 204)
          return null
        }
        if (endpoint.responseType === 'json') {
          const r = s.check(endpoint.response, result)
          if (!r.ok) {
            io.log?.(`${endpoint.id} response does not match its schema`, r.errors)
            throw new BoomailError('INTERNAL', 'The server sent a bad response.', { detail: r.errors })
          }
          return r.value
        }
        return result
      } catch (err) {
        return errorResponse(io, endpoint, event, err)
      }
    }
  }
}

// CSRF, session, params, query and body, in that order.
async function checkRequest(io, endpoint, event) {
  if (endpoint.changesState && io.getHeader(event, STATE_HEADER) !== '1') {
    throw new BoomailError('CSRF', 'Missing X-Boomail header.')
  }
  const session = PUBLIC.has(endpoint.id) ? null : await io.useSession(event)
  const params = endpoint.params ? valid(endpoint.params, io.getRouterParams(event) || {}) : undefined
  const query = endpoint.query ? valid(endpoint.query, io.getQuery(event) || {}) : undefined
  const body = endpoint.bodyType === 'json' ? valid(endpoint.body, await io.readBody(event)) : undefined
  return { event, session, params, query, body }
}

const asBoomail = err => isBoomailError(err) ? err : new BoomailError('INTERNAL', 'Something went wrong.', { cause: err })

function errorResponse(io, endpoint, event, err) {
  const e = asBoomail(err)
  if (e.code === 'INTERNAL') io.log?.(`${endpoint.id} failed`, err)
  io.setResponseStatus(event, e.status || 500)
  const out = { error: { code: e.code, message: e.message } }
  if (e.field !== undefined) out.error.field = e.field
  if (e.info !== undefined) out.error.info = e.info
  return out
}

// One text/event-stream frame. Throws when data does not match the
// endpoint's event schema.
export function streamFrame(endpoint, name, data) {
  const schema = endpoint.events?.[name]
  if (!schema) throw new Error(`${endpoint.id}: unknown event ${name}`)
  const r = s.check(schema, data)
  if (!r.ok) throw new Error(`${endpoint.id}: bad ${name} event: ${r.errors.map(e => `${e.path || '(root)'} ${e.message}`).join('; ')}`)
  return `event: ${name}\ndata: ${JSON.stringify(r.value)}\n\n`
}

export const STREAM_HEADERS = Object.freeze({
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no'
})

// Builds defineStreamRoute. io is defineApiRoute's plus
//   setResponseHeaders(event, headers)
//   onClose?(event, fn)   calls fn when the client goes away; default: the
//                         Node response's close event
//   pingMs?               default 25 s
export function makeDefineStreamRoute(io) {
  const onClose = io.onClose || ((event, fn) => { event.node?.res?.once?.('close', fn) })
  return function defineStreamRoute(endpoint, handler) {
    if (!endpoint?.id || endpoint.responseType !== 'sse' || !endpoint.events) {
      throw new Error('defineStreamRoute needs a streaming endpoint (responseType sse with events) from shared/api.')
    }
    return async event => {
      let args
      try {
        args = await checkRequest(io, endpoint, event)
      } catch (err) {
        return errorResponse(io, endpoint, event, err)
      }
      io.setResponseHeaders(event, STREAM_HEADERS)
      const enc = new TextEncoder()
      const ac = new AbortController()
      let ctrl, open = true, timer = null
      const close = () => {
        if (!open) return
        open = false
        clearInterval(timer)
        try { ctrl.close() } catch { /* already closed */ }
      }
      const send = text => {
        if (!open) return false
        try { ctrl.enqueue(enc.encode(text)); return true } catch { close(); ac.abort('closed'); return false }
      }
      const emit = (name, data) => send(streamFrame(endpoint, name, data))
      const stream = new ReadableStream({
        start(c) { ctrl = c },
        cancel() { open = false; clearInterval(timer); ac.abort('closed') }
      })
      timer = setInterval(() => send(': ping\n\n'), io.pingMs || PING_SECONDS * 1000)
      timer.unref?.()
      onClose(event, () => { if (!ac.signal.aborted) ac.abort('closed'); close() })
      Promise.resolve()
        .then(() => handler({ ...args, emit, signal: ac.signal }))
        .catch(err => {
          if (ac.signal.aborted || !open) return
          const e = asBoomail(err)
          if (e.code === 'INTERNAL') io.log?.(`${endpoint.id} failed`, err)
          if (endpoint.events.error) send(streamFrame(endpoint, 'error', { code: e.code, message: e.message }))
        })
        .finally(close)
      return stream
    }
  }
}

function valid(schema, value) {
  const r = s.check(schema, value)
  if (!r.ok) {
    const first = r.errors[0]
    throw new BoomailError('BAD_REQUEST', first.message, { field: first.path || undefined, detail: r.errors })
  }
  return r.value
}

// An adapter whose methods come from impl. Missing methods reject with a
// clear error. Results are checked against the method list, so a stub that
// drifts from the contract fails the test.
export function stubAdapter(def, impl = {}) {
  const out = {}
  for (const [name, m] of Object.entries(def.methods)) {
    out[name] = async (...args) => {
      if (!impl[name]) {
        if (name === 'close') return undefined
        throw new Error(`${def.name}.${name} is not stubbed.`)
      }
      const r = await impl[name](...args)
      if (m.returns) {
        const c = s.check(m.returns, r)
        if (!c.ok) throw new Error(`${def.name}.${name} stub returned a bad value: ${JSON.stringify(c.errors)}`)
        return c.value
      }
      return r
    }
  }
  return out
}

// An in-memory AiStore (shared/ai-store.js) with the same checks as core's.
// state: { key, keyAt, files: Map(file -> { text, updatedAt }), usage: [],
//          chats: Map(id -> { meta: chatSummary, data, text }) }
export function createAiStoreStub(state = newAiState()) {
  const iso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  if (!state.chats) state.chats = new Map()
  const bytes = t => new TextEncoder().encode(t).length
  const listChats = () => [...state.chats.values()].map(c => ({ ...c.meta }))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id.localeCompare(b.id)))
  const chatInfo = id => {
    checkChatId(id)
    const c = state.chats.get(id)
    return c ? { ...c.meta } : null
  }
  const doc = (scope, key, f) => {
    const x = state.files.get(f)
    const text = x?.text ?? ''
    return { scope, key: MEMORY_SCOPES[scope].dir ? key : null, text, size: new TextEncoder().encode(text).length, max: MEMORY_SCOPES[scope].max, updatedAt: x?.updatedAt ?? null }
  }
  const info = () => ({ set: !!state.key, last4: last4(state.key), updatedAt: state.keyAt })
  return {
    async getKey() { return state.key },
    async keyInfo() { return info() },
    async setKey(key) {
      if (typeof key !== 'string' || key.length < 8 || /\s/.test(key)) throw new BoomailError('BAD_REQUEST', 'Not a key.', { field: 'key' })
      state.key = key
      state.keyAt = iso()
      return info()
    },
    async removeKey() { state.key = null; state.keyAt = null },
    async read(scope, key) { return doc(scope, key, memoryFile(scope, key)) },
    async write(scope, key, text) {
      const f = memoryFile(scope, key)
      checkMemoryText(scope, text)
      if (text === '' && MEMORY_SCOPES[scope].dir) state.files.delete(f)
      else state.files.set(f, { text, updatedAt: iso() })
      return doc(scope, key, f)
    },
    async list() {
      const out = ['user', 'instructions'].map(scope => {
        const d = doc(scope, null, MEMORY_SCOPES[scope].file)
        return { scope, key: null, size: d.size, updatedAt: d.updatedAt }
      })
      for (const [f, x] of [...state.files].sort(([a], [b]) => a.localeCompare(b))) {
        const m = /^(contacts|domains)\/(.+)\.md$/.exec(f)
        if (m) out.push({ scope: m[1] === 'contacts' ? 'address' : 'domain', key: m[2], size: new TextEncoder().encode(x.text).length, updatedAt: x.updatedAt })
      }
      return out
    },
    async appendUsage(line) {
      state.usage.push(valid(usageLine, { ...line, time: line.time ?? iso() }))
    },
    async readUsage(month) {
      valid(monthId, month)
      return state.usage.filter(l => new Date(l.time).toISOString().slice(0, 7) === month).map(l => ({ ...l }))
    },
    async listChats() { return listChats() },
    async chatInfo(id) { return chatInfo(id) },
    async searchChats(q, { limit = 50 } = {}) {
      const terms = searchTerms(q)
      return listChats()
        .filter(c => chatMatches(terms, c.title, state.chats.get(c.id).text))
        .slice(0, limit)
        .map(c => ({ ...c, snippet: terms.length ? chatSnippet(terms, state.chats.get(c.id).text) : '' }))
    },
    async readChat(id) {
      const info = chatInfo(id)
      return info ? { ...info, data: structuredClone(state.chats.get(id).data) } : null
    },
    async writeChat(id, { title = '', createdAt, model = '', turns = 0, text = '', data } = {}) {
      checkChatId(id)
      const body = JSON.stringify({ v: 1, data: data ?? null }) + '\n'
      const size = bytes(body) + bytes(String(text))
      if (size > MAX_CHAT_BYTES) throw new BoomailError('TOO_LARGE', 'A saved chat is too large.', { field: 'data' })
      const old = state.chats.get(id)?.meta
      // Strictly later than any earlier save of this user, as core's.
      state.chatStamp = Math.max(Date.now(), (state.chatStamp || 0) + 1, old ? Date.parse(old.updatedAt) + 1 : 0)
      const now = new Date(state.chatStamp).toISOString()
      const meta = valid(chatSummary, {
        id,
        title: old?.titleAuto ? old.title : cleanChatTitle(title),
        titleAuto: !!old?.titleAuto,
        createdAt: old?.createdAt || (createdAt ? new Date(createdAt).toISOString() : now),
        updatedAt: now,
        turns,
        model: String(model).slice(0, 200),
        size
      })
      state.chats.set(id, { meta, data: JSON.parse(body).data, text: String(text) })
      return { ...meta }
    },
    async setChatTitle(id, title) {
      checkChatId(id)
      const t = cleanChatTitle(title)
      if (!t) throw new BoomailError('BAD_REQUEST', 'Give a title.', { field: 'title' })
      const c = state.chats.get(id)
      if (!c) return null
      c.meta = { ...c.meta, title: t, titleAuto: true }
      return { ...c.meta }
    },
    async removeChat(id) {
      checkChatId(id)
      return state.chats.delete(id)
    },
    async removeAllChats() {
      const n = state.chats.size
      state.chats.clear()
      return n
    }
  }
}

const newAiState = () => ({ key: null, keyAt: null, files: new Map(), usage: [], chats: new Map() })

// Options:
//   user        default test@example.com
//   mailStore, submitter, sieve   method implementations (or full adapters)
//   prefs       a prefs document
//   ai          the user's AI store to start with: { key?, files?: { 'memory.md': text,
//               'contacts/ann@example.com.md': text, ... }, usage?: [usageLine] }
//   io          request accessors for defineApiRoute (test/setup.js passes h3's)
// event.context.session, when set, overrides the stub session; set it to
// null to act as a request without a session.
// The result also has ai (that user's AI store state) and endSession(reason,
// id?), which runs the onSessionEnd hooks of the stub session (or id).
// site: an ai.json value for useAiSite (default: siteDefaults()).
export function createServerStubs({ user = 'test@example.com', mailStore, submitter, sieve, prefs, ai, site, io } = {}) {
  const now = Date.now()
  const session = { id: 'test-session', user, createdAt: now, lastSeen: now }
  const doc = prefs ? s.parse(prefsSchema, prefs) : defaultPrefs()
  const uploads = new Map()
  let next = 1

  const adapters = {
    mailStore: stubAdapter(MAIL_STORE, mailStore),
    submitter: stubAdapter(SUBMITTER, submitter),
    sieve: stubAdapter(SIEVE_STORE, sieve)
  }

  const aiStates = new Map()
  const aiState = newAiState()
  if (ai?.key) { aiState.key = ai.key; aiState.keyAt = '2026-11-23T00:00:00Z' }
  for (const [f, text] of Object.entries(ai?.files || {})) aiState.files.set(f, { text, updatedAt: '2026-11-23T00:00:00Z' })
  for (const l of ai?.usage || []) aiState.usage.push(valid(usageLine, l))
  aiStates.set(user, aiState)
  const endHooks = new Map()

  const passwords = new Map([[user, 'test']])
  const sent = []
  const useSession = (event, _opts) => {
    const ctx = event?.context
    const v = ctx && 'session' in ctx ? ctx.session : session
    if (!v) throw new BoomailError('AUTH_REQUIRED', 'Please sign in.')
    return v
  }
  const helpers = {
    useSession,
    useMailStore: event => (useSession(event), adapters.mailStore),
    async checkLogin({ user: u, password }) { return passwords.has(u) ? passwords.get(u) === password : password === 'test' },
    updateSessionPassword(event, password) { passwords.set(useSession(event).user, password) },
    useSubmitter: event => (useSession(event), adapters.submitter),
    useSieve: event => (useSession(event), adapters.sieve),
    // Recorded in sent, for tests.
    noteSent(event, addresses) { useSession(event); sent.push([...addresses]) },
    usePrefs(event, section) {
      useSession(event)
      const m = SECTIONS[section]
      if (!m) throw new Error(`Unknown prefs section ${section}`)
      return {
        get: () => structuredClone(doc[section]),
        async set(value) {
          doc[section] = valid(m.schema, value)
          return structuredClone(doc[section])
        }
      }
    },
    useAiSite(event) {
      const u = useSession(event).user
      const value = site ? s.parse(siteSchema, site) : siteDefaults()
      const on = value.enabled === true
      const st = aiStates.get(u)
      return {
        site: on,
        enabled: on && Boolean(doc.ai?.enabled) && Boolean(st?.key),
        value: on ? value : { ...siteDefaults(), enabled: false }
      }
    },
    useAiStore(event) {
      const u = useSession(event).user
      if (!aiStates.has(u)) aiStates.set(u, newAiState())
      return createAiStoreStub(aiStates.get(u))
    },
    onSessionEnd(sess, fn) {
      if (!sess?.id || typeof fn !== 'function') throw new Error('onSessionEnd needs a session and a function.')
      if (!endHooks.has(sess.id)) endHooks.set(sess.id, new Set())
      const hooks = endHooks.get(sess.id)
      const once = reason => { hooks.delete(once); fn(reason) }
      hooks.add(once)
      return () => { hooks.delete(once) }
    },
    useUploads(event) {
      useSession(event)
      return {
        add({ name, type, data }) {
          const id = `u${next++}`
          uploads.set(id, { id, name, type, size: data.length, data })
          return { id, name, size: data.length, type }
        },
        get(id) {
          const u = uploads.get(id)
          if (!u) throw new BoomailError('NOT_FOUND', 'Upload not found.')
          return u
        },
        remove(id) {
          if (!uploads.delete(id)) throw new BoomailError('NOT_FOUND', 'Upload not found.')
        },
        list: () => [...uploads.values()].map(({ id, name, size, type }) => ({ id, name, size, type }))
      }
    }
  }
  // The session check looks up globalThis.useSession when a request runs, so
  // setServerStubs() also reaches routes that were imported earlier.
  if (io) {
    const late = { ...io, useSession: (e, o) => (typeof globalThis.useSession === 'function' ? globalThis.useSession : useSession)(e, o) }
    helpers.defineApiRoute = makeDefineApiRoute(late)
    helpers.defineStreamRoute = makeDefineStreamRoute(late)
  }
  // Runs and drops the session's onSessionEnd hooks, as sign out, expiry or a restart would.
  const endSession = (reason = 'signout', id = session.id) => {
    if (!SESSION_END_REASONS.includes(reason)) throw new Error(`Unknown session end reason ${reason}`)
    const hooks = [...(endHooks.get(id) || [])]
    endHooks.delete(id)
    for (const fn of hooks) fn(reason)
    return hooks.length
  }
  return { ...helpers, helpers, session, prefs: doc, adapters, uploads, sent, ai: aiState, endSession }
}

// A tool ctx (shared/ai-tools.js) for tool tests, on the server stubs.
// Options: user, mailStore (method implementations), prefs, ai (as for
// createServerStubs), provider, site, chat ({ id, model, effort }).
// Returns { ctx, events, abort(reason), stubs }: events lists what the tool
// emitted as { event, data }, each checked against CHAT_EVENTS.
export function createToolContext({ user, mailStore, prefs, ai, provider, site, chat } = {}) {
  const stubs = createServerStubs({ user, mailStore, prefs, ai, site })
  const event = { context: {} }
  const events = []
  const ac = new AbortController()
  const siteValue = site || siteDefaults()
  const emit = (name, data) => {
    const schema = CHAT_EVENTS[name]
    if (!schema) throw new Error(`Unknown chat event ${name}`)
    events.push({ event: name, data: valid(schema, data) })
    return true
  }
  const ctx = {
    mailStore: readOnlyMailStore(stubs.adapters.mailStore),
    aiStore: stubs.useAiStore(event),
    provider: provider || { chat() { throw new Error('provider.chat is not stubbed.') } },
    session: { id: stubs.session.id, user: stubs.session.user },
    emit,
    signal: ac.signal,
    prefs: section => {
      if (!SECTIONS[section]) throw new Error(`Unknown prefs section ${section}`)
      return structuredClone(stubs.prefs[section])
    },
    site: siteValue,
    chat: { id: 'test-chat', model: siteValue.models.find(m => m.default).id, effort: 'medium', jobs: new Map(), ...chat },
    callId: 'call_test'
  }
  return { ctx, events, abort: (reason = 'user') => ac.abort(reason), stubs }
}
