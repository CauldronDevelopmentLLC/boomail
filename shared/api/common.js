// Building blocks for the API schemas.
//
// An endpoint is a plain object:
//   { id, method, path, layer, doc,
//     params?   path parameters (object schema), for example :id
//     query?    query string (object schema; values arrive as text, so numbers
//               and booleans use coerce)
//     body?     JSON body (schema), or bodyType 'multipart' for uploads
//     response  JSON response (schema), or responseType 'none' (204), 'text',
//               'bytes' or 'sse' }
// layer names the Nuxt layer that implements the route.
// Every request that changes state (not GET) must send X-Boomail: 1.

import * as s from '../schema.js'
import { ERROR_CODES } from '../errors.js'

export const STATE_HEADER = 'x-boomail'
export const SESSION_COOKIE = 'boomail_sid'

export const folderPath = s.string({ min: 1, max: 1000 })
export const uid = s.number({ int: true, min: 1, max: 4294967295, coerce: true })
export const uidValidity = s.number({ int: true, min: 1, max: 4294967295 })
export const isoDate = s.string({ pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/ })
export const shortText = s.string({ max: 1000 })
export const id = s.string({ min: 1, max: 128, pattern: /^[A-Za-z0-9_-]+$/ })

// An address as it appears in a message. Incoming mail can hold broken
// addresses, so address is plain text, not email().
export const address = s.object({
  name: s.string({ max: 1000 }),
  address: s.string({ max: 1000 })
})
export const addressList = s.array(address, { max: 10000 })

export const flags = s.object({
  seen: s.boolean(),
  answered: s.boolean(),
  flagged: s.boolean(),
  draft: s.boolean(),
  forwarded: s.boolean(),
  mdnSent: s.boolean()
})

export const folderRole = s.oneOf(['inbox', 'drafts', 'sent', 'trash', 'spam', 'archive', 'junk'])
export const sortField = s.oneOf(['date', 'arrival', 'from', 'to', 'cc', 'subject', 'size'])
export const sortDir = s.oneOf(['asc', 'desc'])
export const priority = s.oneOf(['high', 'normal', 'low'])

export const errorBody = s.object({
  error: s.object({
    code: s.oneOf(ERROR_CODES),
    message: s.string({ max: 2000 }),
    field: s.optional(s.string({ max: 200 })),
    // A refused address and the mail server's reply (send errors).
    info: s.optional(s.object({
      address: s.optional(s.string({ max: 500 })),
      reply: s.optional(s.string({ max: 500 }))
    }))
  })
})

export function endpoint(def) {
  const e = { responseType: 'json', bodyType: def.body ? 'json' : 'none', ...def }
  e.changesState = e.method !== 'GET'
  return Object.freeze(e)
}
