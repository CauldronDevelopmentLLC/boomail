// The client API that core gives every Options API component, through Nuxt
// plugins on app.config.globalProperties:
//
//   this.$api       one method per endpoint in shared/api (below)
//   this.$session   { loggedIn, user, displayName, idleTimeout, prefs, ai }, plus login() and logout()
//   this.$prefs     get(section) and set(section, value)
//   this.$events    on(name, handler) -> off(), for the SSE events in shared/events.js
//   this.$registry  registerNav, registerOptionsPanel, registerOptionsSection, registerMessageAction, registerSidebar, registerListTool, registerView, registerAside, view(id) (shared/registries.js)
//   this.$t         this.$t('compose.send', { n: 2 }) -> text
//   this.$toast     this.$toast('Moved 3 messages to Lists.IEEE', { kind: 'success' })
//   this.$pageContext  what the user is looking at, for the AI pane (shared/page-context.js)
//
// createPluginStubs() below gives in-memory versions for unit tests, so a
// feature can test its components without core:
//
//   import { mount } from '@vue/test-utils'
//   import { reactive } from 'vue'
//   import { createPluginStubs } from '#shared/plugins.js'
//   const stubs = createPluginStubs({ reactive, api: { 'mail.list': q => ({ ...page }) } })
//   mount(MyList, { global: { mocks: stubs.globals } })

import * as s from './schema.js'
import { ENDPOINTS, MODULES, STREAMS } from './api/index.js'
import { BoomailError, ERRORS } from './errors.js'
import { EVENTS, checkEvent } from './events.js'
import { SECTIONS, defaultPrefs, prefs as prefsSchema } from './prefs/index.js'
import { LANGUAGES, LANGUAGE_NAMES } from './prefs/display.js'
import { REGISTRIES } from './registries.js'
import { createPageContext } from './page-context.js'

// ---------------------------------------------------------------------------
// this.$api
//
// this.$api.<module>.<name>(...) for every endpoint, where <module>.<name> is
// the endpoint id (for example this.$api.mail.list for mail.list).
// Arguments, by endpoint:
//   GET with a query            (query)              mail.list({ folder: 'INBOX', page: 2 })
//   JSON body                   (body)               mail.actions({ folder, uids, action: 'seen' })
//   path params and a body      (params, body)       compose.saveDraft({ id }, draft)
//   path params only            (params)             compose.removeUpload({ id })
//   query, DELETE               (query)              folders.remove({ path })
//   multipart upload            (files, { onProgress(loaded, total), signal })  compose.upload([file])
// Every method also takes a last options argument { signal }.
// Returns: the parsed JSON response (checked against the schema), undefined
// for 'none' (204), a string for 'text', a Blob for 'bytes'.
// Errors: rejects with BoomailError (code, status, message, field). On 401
// core clears its stores and calls router.replace('/login') before rejecting.
// this.$api.url(id, query) returns the full URL for an endpoint, for <img src>
// and download links (mail.part).
// The SSE endpoint notify.events is not a method; use this.$events.
//
// Streaming endpoints (STREAMS in shared/api/index.js, phase 4: ai.chat) are
// methods too, with a last options argument { onEvent(name, data), signal }:
//   await this.$api.ai.chat({ chatId, text, context }, { onEvent, signal })
// The request is checked like any other. onEvent gets each event of the
// text/event-stream, checked against endpoint.events. It resolves when the
// stream ends; rejects with BoomailError when the route answers an error
// status before the stream starts; aborting signal closes the request (the
// server stops the turn with reason closed) and rejects with an AbortError.

export function apiArgs(e) {
  if (e.bodyType === 'multipart') return ['files', 'options']
  const a = []
  if (e.params) a.push('params')
  if (e.query) a.push('query')
  if (e.bodyType === 'json') a.push('body')
  return a
}

export const API_METHODS = Object.freeze(Object.fromEntries(
  ENDPOINTS.filter(e => e.responseType !== 'sse').map(e => [e.id, Object.freeze({
    id: e.id, method: e.method, path: e.path, args: apiArgs(e), returns: e.responseType
  })])
))

// The streaming methods (4.C adds them to core's client).
export const STREAM_METHODS = Object.freeze(Object.fromEntries(
  STREAMS.map(e => [e.id, Object.freeze({ id: e.id, method: e.method, path: e.path, args: [...apiArgs(e), 'options'], events: Object.keys(e.events) })])
))

// ---------------------------------------------------------------------------
// this.$session (reactive)
//   loggedIn: boolean, user: string, displayName: string, idleTimeout: number,
//   prefs: { theme, language, timezone }
//   ai: { site, enabled }       from the session summary (shared/api/session.js).
//                               site: Options › AI shows. enabled: the pane shows.
//   refresh(): Promise<void>    reloads the summary (GET /api/session), for
//                               example after Options › AI saved a key
//   login(email, password): Promise<void>   rejects AUTH_FAILED or RATE_LIMITED
//   logout(): Promise<void>                 then router.replace('/login')
//
// this.$prefs (reactive)
//   loaded: boolean
//   get(section): the section value; read in computed, never mutate it
//   set(section, value): Promise<value>     checks the section schema, saves
//                                           the whole document with PUT /api/prefs
//   A feature writes only its own section (see OWNER in shared/prefs/).
//
// this.$events
//   on(name, handler(data)): returns off()  name from shared/events.js; call
//                                           off() in beforeUnmount
//   connected: boolean (reactive)
//
// this.$registry (reactive lists, sorted by order)
//   registerNav(entry), registerOptionsPanel(entry), registerOptionsSection(entry), registerMessageAction(entry), registerSidebar(entry), registerListTool(entry), registerView(entry), registerAside(entry), view(id)
//   nav, optionsPanels, messageActions, sidebars, listTools, asides: arrays of the checked entries; sidebar: the lowest order
//   aside: the lowest order aside whose enabled() is true (or has none), else null
//   Layers register in a Nuxt plugin of their own.
//
// this.$t(key, params?) -> string
//   key is "<layer>.<name>". {name} in the text is replaced from params.
//   Lookup: the current language, then English, then the key itself.
//   Each layer adds its messages files from its plugin:
//     this.$t.add(layer, messages)          English (lang defaults to 'en')
//     this.$t.add(layer, messagesDe, 'de')  de, it, ka: same keys and {placeholders}
//   this.$t.locale       the current language (reactive): en, de, it or ka;
//                        follows display.language, set it to switch at once
//   this.$t.tag          the BCP-47 tag for Intl dates and numbers
//   this.$t.languages    LANGUAGES; this.$t.names: each one's own name
//   this.$t.error(err)   text for an API error: core.error.<code> when core
//                        has it, else err.message (server text is English)
//   Plain modules read the language with currentTag() from
//   #layers/core/lib/i18n.js.
//
// this.$toast(message, { kind: 'info' | 'success' | 'error', timeout?, action?: { label, icon, run } })

export const PLUGINS = Object.freeze(['$api', '$session', '$prefs', '$events', '$registry', '$t', '$toast', '$pageContext'])

// ---------------------------------------------------------------------------
// Stubs for unit tests

const notStubbed = id => () => Promise.reject(new BoomailError('NOT_FOUND', `No stub for ${id}.`))

function checked(schema, value, what) {
  const r = s.check(schema, value)
  if (!r.ok) throw new Error(`${what} does not match its schema: ${r.errors.map(e => `${e.path || '(root)'} ${e.message}`).join('; ')}`)
  return r.value
}

// api: { [endpoint id]: (args...) => result }. Requests and results are
// checked against the endpoint schemas, so tests catch contract drift.
// Each call is recorded in stubs.calls as { id, args }.
export function createApiStub(api = {}, calls = []) {
  const out = { url: (id, query = {}) => `/api${byIdPath(id)}?${new URLSearchParams(query)}` }
  for (const [mod, defs] of Object.entries(MODULES)) {
    out[mod] = {}
    for (const e of Object.values(defs)) {
      if (!e || typeof e.method !== 'string' || (e.responseType === 'sse' && !e.events)) continue
      const name = e.id.split('.')[1]
      const impl = api[e.id] || notStubbed(e.id)
      if (e.events) {
        out[mod][name] = streamStub(e, api[e.id], calls)
        continue
      }
      out[mod][name] = async (...args) => {
        calls.push({ id: e.id, args })
        const named = apiArgs(e)
        named.forEach((n, i) => {
          if (n === 'params') checked(e.params, args[i], `${e.id} params`)
          if (n === 'query') args[i] = checked(e.query, args[i] ?? {}, `${e.id} query`)
          if (n === 'body') checked(e.body, args[i], `${e.id} body`)
        })
        const result = await impl(...args)
        if (e.responseType === 'json') return checked(e.response, result, `${e.id} response`)
        return result
      }
    }
  }
  return out
}

// A stream method stub. impl(...args, { emit, signal }) calls emit(name, data)
// for each event, or returns a list of { event, data } (a recorded stream
// from test/fixtures/ai/streams/) to send in order. Events are checked.
function streamStub(e, impl, calls) {
  const named = apiArgs(e)
  return async (...args) => {
    calls.push({ id: e.id, args })
    const opts = args[named.length] || {}
    named.forEach((n, i) => {
      if (n === 'params') checked(e.params, args[i], `${e.id} params`)
      if (n === 'query') args[i] = checked(e.query, args[i] ?? {}, `${e.id} query`)
      if (n === 'body') args[i] = checked(e.body, args[i], `${e.id} body`)
    })
    if (!impl) throw new BoomailError('NOT_FOUND', `No stub for ${e.id}.`)
    const emit = (name, data) => {
      if (!e.events[name]) throw new Error(`${e.id}: unknown event ${name}`)
      const v = checked(e.events[name], data, `${e.id} ${name} event`)
      opts.onEvent?.(name, v)
    }
    const r = await impl(...args.slice(0, named.length), { emit, signal: opts.signal })
    if (Array.isArray(r)) {
      for (const x of r) {
        if (opts.signal?.aborted) throw new DOMException('The request was aborted.', 'AbortError')
        emit(x.event, x.data)
      }
    }
  }
}

function byIdPath(id) {
  const e = ENDPOINTS.find(x => x.id === id)
  if (!e) throw new Error(`Unknown endpoint ${id}`)
  return e.path.replace(/^\/api/, '')
}

// Options:
//   reactive    Vue's reactive (pass it so components update); default: identity
//   api         endpoint stubs, see createApiStub
//   user        login address; default test@example.com
//   prefs       a prefs document; missing parts get defaults
//   messages    { 'layer.key': 'text' } (English)
//   locale      the starting $t.locale; default 'en'
//   ai          the session's ai summary; default { site: false, enabled: false }
// Returns { globals, calls, toasts, emit(name, data), ...each plugin }.
// $pageContext is createPageContext() from shared/page-context.js.
// globals is what @vue/test-utils takes as global.mocks.
export function createPluginStubs({ reactive = x => x, api, user = 'test@example.com', prefs, messages = {}, locale = 'en', ai = { site: false, enabled: false } } = {}) {
  const calls = []
  const toasts = []
  const doc = reactive(prefs ? checked(prefsSchema, prefs, 'prefs') : defaultPrefs())
  const listeners = {}
  const lists = reactive({ nav: [], optionsPanels: [], optionsSections: [], messageActions: [], sidebars: [], listTools: [], views: [], asides: [] })
  const dict = { ...messages }

  const $session = reactive({
    loggedIn: true, user, displayName: (Array.isArray(doc.identities) ? doc.identities[0]?.name : doc.identities?.name) || '', idleTimeout: 8 * 3600,
    prefs: { theme: doc.display.theme, language: doc.display.language, timezone: doc.display.timezone },
    ai: { ...ai },
    async refresh() {},
    async login(email) { $session.loggedIn = true; $session.user = email.toLowerCase() },
    async logout() { $session.loggedIn = false }
  })

  const $prefs = reactive({
    loaded: true,
    get(section) {
      if (!SECTIONS[section]) throw new Error(`Unknown prefs section ${section}`)
      return doc[section]
    },
    async set(section, value) {
      if (!SECTIONS[section]) throw new Error(`Unknown prefs section ${section}`)
      doc[section] = checked(SECTIONS[section].schema, value, `prefs.${section}`)
      return doc[section]
    }
  })

  const $events = reactive({
    connected: true,
    on(name, fn) {
      if (!EVENTS[name]) throw new Error(`Unknown event ${name}`)
      ;(listeners[name] ||= new Set()).add(fn)
      return () => listeners[name].delete(fn)
    }
  })

  const add = (kind, list) => entry => {
    const v = checked(REGISTRIES[kind], entry, `${kind} entry`)
    lists[list] = [...lists[list].filter(x => x.id !== v.id), v].sort((a, b) => a.order - b.order)
  }
  const $registry = {
    registerNav: add('nav', 'nav'),
    registerOptionsPanel: add('optionsPanel', 'optionsPanels'),
    registerOptionsSection: add('optionsSection', 'optionsSections'),
    registerMessageAction: add('messageAction', 'messageActions'),
    registerSidebar: add('sidebar', 'sidebars'),
    registerListTool: add('listTool', 'listTools'),
    registerView: add('view', 'views'),
    registerAside: add('aside', 'asides'),
    get asides() { return lists.asides },
    get aside() { return lists.asides.find(a => !a.enabled || a.enabled()) || null },
    get views() { return lists.views },
    view(id) { return lists.views.find(v => v.id === id)?.component || null },
    get nav() { return lists.nav },
    get optionsPanels() { return lists.optionsPanels },
    get optionsSections() { return lists.optionsSections },
    sectionsFor(panel) { return lists.optionsSections.filter(x => x.panel === panel) },
    get messageActions() { return lists.messageActions },
    get sidebars() { return lists.sidebars },
    get sidebar() { return lists.sidebars[0] || null },
    get listTools() { return lists.listTools }
  }

  const lang = reactive({ locale: LANGUAGES.includes(locale) ? locale : 'en' })
  const dicts = Object.fromEntries(LANGUAGES.map(l => [l, l === 'en' ? dict : {}]))
  const $t = (key, params = {}) => String((lang.locale !== 'en' ? dicts[lang.locale][key] : undefined) ?? dict[key] ?? key)
    .replace(/\{(\w+)\}/g, (m, k) => k in params ? String(params[k]) : m)
  $t.add = (layer, msgs, l = 'en') => {
    if (!dicts[l]) return
    for (const [k, v] of Object.entries(msgs || {})) if (v !== '' && v != null) dicts[l][`${layer}.${k}`] = v
  }
  $t.has = key => Object.hasOwn(dict, key)
  $t.error = (err, params) => (err?.code && $t.has(`core.error.${err.code}`) ? $t(`core.error.${err.code}`, params) : err?.message || String(err ?? ''))
  $t.setLocale = l => (lang.locale = LANGUAGES.includes(l) ? l : 'en')
  Object.defineProperties($t, {
    locale: { get: () => lang.locale, set: l => { $t.setLocale(l) }, enumerable: true },
    tag: { get: () => lang.locale, enumerable: true },
    languages: { value: LANGUAGES, enumerable: true },
    names: { value: LANGUAGE_NAMES, enumerable: true }
  })

  const $toast = (message, opts = {}) => { toasts.push({ message, ...opts }) }
  const $api = createApiStub(api, calls)

  function emit(name, data) {
    const r = checkEvent(name, data)
    if (!r.ok) throw new Error(`Bad ${name} event: ${JSON.stringify(r.errors)}`)
    for (const fn of listeners[name] || []) fn(r.value)
  }

  const $pageContext = createPageContext({ reactive })

  const globals = { $api, $session, $prefs, $events, $registry, $t, $toast, $pageContext }
  return { globals, calls, toasts, emit, ...globals }
}

// The error a stub should throw to act like a failed request.
export function apiError(code, message, field) {
  if (!Object.hasOwn(ERRORS, code)) throw new Error(`Unknown error code ${code}`)
  return new BoomailError(code, message || code, { field })
}
