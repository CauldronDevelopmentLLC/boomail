// Server-Sent Events on GET /api/events (layer notify).
//   event: <name>
//   data: <JSON that matches EVENTS[name]>
// A ": ping" comment comes every 25 s so Apache keeps the stream open.
// On session {"state":"expired"} the UI clears its stores and calls
// router.replace('/login').

import * as s from './schema.js'
import { folderPath, uid } from './api/common.js'

export const PING_SECONDS = 25

export const EVENTS = Object.freeze({
  // New counts for one folder.
  folder: s.object({
    path: folderPath,
    total: s.number({ int: true, min: 0 }),
    unseen: s.number({ int: true, min: 0 })
  }),
  // New messages arrived. from and subject describe the newest one.
  new: s.object({
    folder: folderPath,
    uids: s.array(uid, { min: 1 }),
    from: s.string({ max: 1000 }),
    subject: s.string({ max: 10000 })
  }),
  // Messages left the folder.
  expunged: s.object({
    folder: folderPath,
    uids: s.array(uid, { min: 1 })
  }),
  session: s.object({
    state: s.oneOf(['expired'])
  })
})

export const EVENT_NAMES = Object.freeze(Object.keys(EVENTS))

export function checkEvent(name, data) {
  if (!Object.hasOwn(EVENTS, name)) {
    return { ok: false, value: undefined, errors: [{ path: '', message: `Unknown event ${name}.` }] }
  }
  return s.check(EVENTS[name], data)
}

// One SSE frame. Throws if data does not match the event schema.
export function formatEvent(name, data) {
  const r = checkEvent(name, data)
  if (!r.ok) throw new Error(`Bad ${name} event: ${r.errors.map(e => `${e.path} ${e.message}`).join('; ')}`)
  return `event: ${name}\ndata: ${JSON.stringify(r.value)}\n\n`
}

export const PING_FRAME = ': ping\n\n'
