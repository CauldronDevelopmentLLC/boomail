// The page context (plan #ai-ui): what the user is looking at, so the AI
// pane can offer it as context chips and send it with a chat message. Core
// keeps it in a reactive store and gives it to components as
// this.$pageContext. Layers publish their part; the AI layer only reads it,
// so no feature imports another.
//
//   this.$pageContext (reactive)
//     view        VIEWS: 'list', 'message', 'compose', 'search', 'other' or ''
//     folder      the open folder, or ''
//     selection   [{ folder, uid, uidValidity? }] selected list rows
//     message     { folder, uid, uidValidity? } the open message, or null
//     draft       draft fields (below) of the open compose, or null
//     set(owner, part)    the owner's part: any of view, folder, selection,
//                         message, draft. Keys left out keep their value.
//                         The list sets { view, folder, selection }, the
//                         reader { view, message }, compose { view, draft }.
//     clear(owner)        drops what owner set (call it in beforeUnmount)
//     snapshot()          the plain data above, checked against `context`;
//                         the pane sends it as the chat body's context
//     serve({ insert(text, opts), replace(fields) }) -> off()
//                         compose offers its editor, once its message has
//                         loaded. insert puts text at the cursor, or with
//                         opts.at 'top' at the start of the body (above the
//                         signature and the quote) with a blank line after
//                         it; replace sets the given draft fields.
//     serving             true while an editor serves
//     whenServing(ms) -> Promise<boolean>       true once an editor serves
//                         (at once when one does), false after ms. The AI
//                         pane opens compose, waits, then inserts.
//     insert(text, { at: 'cursor'|'top' }?) -> Promise<boolean>
//                                               false when no editor serves
//     replace(fields) -> Promise<boolean>       fields: a part of draftFields
//     on(name, handler(data)) -> off()          PAGE_EVENTS below
//     emit(name, data)                          checks data, calls handlers
//
// The list refreshes on movesAccepted, which the AI pane emits after it sent
// the accepted moves through POST /api/messages/actions.

import * as s from './schema.js'
import { folderPath, uid, uidValidity } from './api/common.js'
import { MODES } from './api/compose.js'

export const VIEWS = Object.freeze(['list', 'message', 'compose', 'search', 'other', ''])

export const pageRef = s.object({ folder: folderPath, uid, uidValidity: s.optional(uidValidity) })

// What compose shows. Addresses are the text the user typed.
export const draftFields = s.object({
  mode: s.optional(s.oneOf(MODES), 'new'),
  from: s.optional(s.string({ max: 1000 }), ''),
  to: s.optional(s.string({ max: 20000 }), ''),
  cc: s.optional(s.string({ max: 20000 }), ''),
  bcc: s.optional(s.string({ max: 20000 }), ''),
  subject: s.optional(s.string({ max: 2000 }), ''),
  body: s.optional(s.string({ max: 200000 }), ''),
  inReplyTo: s.optional(s.nullable(s.string({ max: 2000 })), null),
  // The message this draft answers or forwards.
  source: s.optional(s.nullable(pageRef), null)
})

// The fields replace() may set.
export const replaceFields = s.object({
  to: s.optional(s.string({ max: 20000 })),
  cc: s.optional(s.string({ max: 20000 })),
  subject: s.optional(s.string({ max: 2000 })),
  body: s.optional(s.string({ max: 200000 })),
  from: s.optional(s.string({ max: 1000 })) // compose keeps it only when one of the user's From entries owns it
})

export const context = s.object({
  view: s.optional(s.oneOf(VIEWS), ''),
  folder: s.optional(s.union(folderPath, s.string({ max: 0 })), ''),
  selection: s.optional(s.array(pageRef, { max: 1000 }), () => []),
  message: s.optional(s.nullable(pageRef), null),
  draft: s.optional(s.nullable(draftFields), null)
})

export const emptyContext = () => s.check(context, {}).value

export const PAGE_EVENTS = Object.freeze({
  // The user accepted a moves proposal; the moves already ran.
  movesAccepted: s.object({
    moves: s.array(s.object({ folder: folderPath, uid, target: folderPath }), { min: 1, max: 500 })
  })
})

export const PAGE_CONTEXT_KEYS = Object.freeze(['view', 'folder', 'selection', 'message', 'draft'])

export const INSERT_AT = Object.freeze(['cursor', 'top'])

function checked(schema, value, what) {
  const r = s.check(schema, value)
  if (!r.ok) throw new Error(`${what} does not match its schema: ${r.errors.map(e => `${e.path || '(root)'} ${e.message}`).join('; ')}`)
  return r.value
}

// The store described at the top. createPluginStubs() uses it as
// this.$pageContext; core may use it as its implementation (pass Vue's
// reactive). Parts are merged in the order owners first set them.
export function createPageContext({ reactive = x => x } = {}) {
  const parts = new Map()
  const listeners = {}
  let editor = null
  let waiters = []
  const store = reactive({ ...emptyContext(), serving: false })

  const recompute = () => {
    const v = emptyContext()
    for (const p of parts.values()) Object.assign(v, p)
    for (const k of PAGE_CONTEXT_KEYS) store[k] = v[k]
  }

  Object.assign(store, {
    set(owner, part = {}) {
      if (typeof owner !== 'string' || !owner) throw new Error('pageContext.set needs an owner name.')
      const v = checked(context, part, `pageContext part of ${owner}`)
      const only = Object.fromEntries(Object.keys(part).map(k => [k, v[k]]))
      parts.set(owner, { ...parts.get(owner), ...only })
      recompute()
    },
    clear(owner) {
      parts.delete(owner)
      recompute()
    },
    snapshot() {
      return checked(context, toRaw(Object.fromEntries(PAGE_CONTEXT_KEYS.map(k => [k, store[k]]))), 'page context')
    },
    serve(handlers) {
      if (typeof handlers?.insert !== 'function' || typeof handlers?.replace !== 'function') throw new Error('serve needs insert and replace.')
      editor = handlers
      store.serving = true
      const ready = waiters
      waiters = []
      for (const w of ready) w(true)
      return () => {
        if (editor !== handlers) return
        editor = null
        store.serving = false
      }
    },
    whenServing(ms = 15000) {
      if (editor) return Promise.resolve(true)
      return new Promise(resolve => {
        let done = false
        const finish = v => { if (!done) { done = true; clearTimeout(timer); resolve(v) } }
        const timer = setTimeout(() => { waiters = waiters.filter(w => w !== finish); finish(false) }, ms)
        waiters.push(finish)
      })
    },
    async insert(text, opts = {}) {
      const at = opts?.at ?? 'cursor'
      if (!INSERT_AT.includes(at)) throw new Error(`insert at must be one of ${INSERT_AT.join(', ')}.`)
      if (!editor) return false
      await editor.insert(String(text), { at })
      return true
    },
    async replace(fields) {
      const v = checked(replaceFields, fields, 'replace fields')
      if (!editor) return false
      await editor.replace(v)
      return true
    },
    on(name, fn) {
      if (!PAGE_EVENTS[name]) throw new Error(`Unknown page event ${name}`)
      ;(listeners[name] ||= new Set()).add(fn)
      return () => listeners[name].delete(fn)
    },
    emit(name, data) {
      if (!PAGE_EVENTS[name]) throw new Error(`Unknown page event ${name}`)
      const v = checked(PAGE_EVENTS[name], data, `${name} event`)
      for (const fn of listeners[name] || []) fn(v)
    }
  })
  return store
}

// A plain copy of a (maybe reactive) value without importing Vue.
function toRaw(v) {
  return v === null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v))
}
