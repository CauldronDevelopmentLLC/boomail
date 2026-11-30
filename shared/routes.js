// Page URLs that layers may link to. Paths are relative to the app base URL
// (the router adds /boomail/ or /webmail/). Build links with href() so a typo
// or a bad parameter fails fast.
//
//   href('compose', { mode: 'reply', folder: 'INBOX', uid: 42 })
//   -> '/compose?mode=reply&folder=INBOX&uid=42'

import * as s from './schema.js'
import { folderPath, uid } from './api/common.js'
import { MODES } from './api/compose.js'
import { WHERE } from './api/search.js'

const panelId = s.string({ min: 1, max: 64, pattern: /^[a-z0-9][a-z0-9-]*$/ })

// path: the page path. params: path parameters, written as :name in path.
// query: query parameters. layer: the layer that has the page.
export const PAGES = Object.freeze({
  mail: { path: '/', layer: 'mail', query: s.object({ folder: s.optional(folderPath), uid: s.optional(uid) }) },
  // Reading a message is its own view: the folder pane stays, the list is replaced.
  message: { path: '/message', layer: 'mail', query: s.object({ folder: folderPath, uid }) },
  login: { path: '/login', layer: 'core', query: s.object({}) },
  compose: {
    path: '/compose', layer: 'compose',
    query: s.object({
      mode: s.optional(s.oneOf(MODES)),
      folder: s.optional(folderPath),
      uid: s.optional(uid),
      to: s.optional(s.string({ max: 2000 })),
      subject: s.optional(s.string({ max: 998 })),
      body: s.optional(s.string({ max: 10000 }))
    })
  },
  print: {
    path: '/message/print', layer: 'mail',
    query: s.object({ folder: folderPath, uid, images: s.optional(s.boolean({ coerce: true })), mode: s.optional(s.oneOf(['html', 'text'])) })
  },
  // Old URLs. Filters and folders are Options sections now; these pages redirect
  // to /options/folders and /options/filters.
  folders: { path: '/folders', layer: 'folders', query: s.object({}) },
  // all=1: every subscribed folder (folder is then left out).
  search: {
    path: '/search', layer: 'search',
    query: s.object({ folder: s.optional(folderPath), all: s.optional(s.oneOf(['1'])), q: s.optional(s.string({ max: 1000 })), where: s.optional(s.oneOf(WHERE)), page: s.optional(s.number({ int: true, min: 1, coerce: true })) })
  },
  // All mail with one address or @domain (search layer).
  correspondence: { path: '/with', layer: 'search', query: s.object({ who: s.optional(s.string({ max: 320 })), page: s.optional(s.number({ int: true, min: 1, coerce: true })) }) },
  filters: { path: '/filters', layer: 'filters', query: s.object({}) },
  options: { path: '/options/:panel', layer: 'options', params: s.object({ panel: panelId }), query: s.object({}) },
  kitGallery: { path: '/dev/kit', layer: 'kit', query: s.object({}) }
})

// Options panel ids that other layers may link to. Each panel registers
// itself with registerOptionsPanel() under the same id.
export const OPTIONS_PANELS = Object.freeze({
  general: 'general', // language, time zone, date and hour format, and the notify layer's browser notifications (options); first
  compose: 'compose', // name, signature, own addresses and compose settings (options)
  display: 'display', // "Messages": messages per page and the message list columns (options)
  folders: 'folders', // folders: manage, unseen counts, per-folder threads and collapsed (folders layer)
  filters: 'filters', // mail filters (filters layer)
  safe: 'safe', // safe senders: mail that skips Spam (filters layer)
  theme: 'theme', // themes
  password: 'password', // password
  ai: 'ai' // the AI assistant: key, model, memory, usage (ai layer, phase 4)
})

// Old panel ids that now live in another panel; the options host redirects them.
export const OPTIONS_PANEL_ALIASES = Object.freeze({ identities: 'compose', 'folder-display': 'folders', columns: 'display', notifications: 'general' })

export function href(name, params = {}) {
  const page = PAGES[name]
  if (!page) throw new Error(`Unknown page ${name}`)
  const pathKeys = page.params ? Object.keys(page.params.shape) : []
  const pathParams = {}, query = {}
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    if (pathKeys.includes(k)) pathParams[k] = v
    else query[k] = v
  }
  if (page.params) s.parse(page.params, pathParams)
  s.parse(page.query, query)
  const path = page.path.replace(/:(\w+)/g, (_, k) => encodeURIComponent(pathParams[k]))
  const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString()
  return qs ? `${path}?${qs}` : path
}
