// Every endpoint, by id. Contract tests check that each one has a route.

import * as auth from './auth.js'
import * as session from './session.js'
import * as folders from './folders.js'
import * as mail from './mail.js'
import * as search from './search.js'
import * as compose from './compose.js'
import * as prefs from './prefs.js'
import * as filters from './filters.js'
import * as password from './password.js'
import * as notify from './notify.js'
import * as themes from './themes.js'
import * as ai from './ai.js'

export const MODULES = Object.freeze({ auth, session, folders, mail, search, compose, prefs, filters, password, notify, themes, ai })

export const ENDPOINTS = Object.freeze(
  Object.values(MODULES)
    .flatMap(m => Object.values(m))
    .filter(v => v && typeof v === 'object' && typeof v.method === 'string' && typeof v.path === 'string')
)

export const byId = Object.freeze(Object.fromEntries(ENDPOINTS.map(e => [e.id, e])))

// The streaming routes (responseType 'sse' with events: a POST that answers
// text/event-stream), written with defineStreamRoute. GET /api/events is a
// plain 'sse' route without events.
export const STREAMS = Object.freeze(ENDPOINTS.filter(e => e.responseType === 'sse' && e.events))

// Nuxt server route file for an endpoint, relative to its layer, for example
// "server/api/folders.get.js" or "server/api/attachments/[id].delete.js".
export function routeFile(e) {
  const p = e.path.replace(/^\/api\//, '').replace(/:(\w+)/g, '[$1]')
  return `server/api/${p}.${e.method.toLowerCase()}.js`
}
