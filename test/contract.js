// Contract test helpers. Call a route handler like a browser would and check
// its output against the shared schemas.
//
//   import { callRoute, setServerStubs } from '#test/contract.js'
//   import { list } from '#shared/api/mail.js'
//   import handler from '../server/api/messages.get.js'
//   setServerStubs({ mailStore: { listMessages: async () => ({ ... }) } })
//   const res = await callRoute(list, handler, { query: { folder: 'INBOX' } })
//   expect(res.status).toBe(200)        // res.body already matches list.response
//
// Streaming routes (defineStreamRoute, phase 4) use callStreamRoute, which
// collects the events, each checked against endpoint.events:
//   const res = await callStreamRoute(chat, handler, { body: { chatId: 'c1', text: 'Hi' } })
//   expect(res.events.map(e => e.event)).toEqual(['text', 'usage', 'context', 'done'])
// stopAfter: n closes the request after n events, as the pane's Esc does;
// the route's signal then aborts with reason 'closed'.
//
// callRoute checks the request against the endpoint first, so a test cannot
// pass by sending what the UI never would. It fails the test when a 2xx
// response does not match endpoint.response, or an error does not match the
// error body schema.

import { createApp, createRouter, toWebHandler, defineEventHandler } from 'h3'
import * as s from '../shared/schema.js'
import { errorBody, STATE_HEADER } from '../shared/api/common.js'
import { createServerStubs, HELPERS } from '../shared/server-helpers.js'
import { h3io } from './setup.js'

// Replace the server helper stubs on globalThis. Returns the stubs, so a
// test can read stubs.prefs, stubs.uploads, stubs.adapters or stubs.ai, and
// call stubs.endSession('signout') to run the onSessionEnd hooks.
export function setServerStubs(opts = {}) {
  const stubs = createServerStubs({ io: h3io, ...opts })
  for (const k of HELPERS) globalThis[k] = stubs[k]
  return stubs
}

function fill(path, params = {}) {
  return path.replace(/:(\w+)/g, (_, k) => encodeURIComponent(params[k]))
}

// options: { params, query, body, headers, session (null for none), raw }
// raw: true skips the request check, to test that the route rejects bad input.
export async function callRoute(endpoint, handler, opts = {}) {
  const res = await send(endpoint, handler, opts)
  const out = { status: res.status, headers: res.headers, body: undefined }
  const type = res.headers.get('content-type') || ''
  if (res.status === 204) {
    out.body = null
  } else if (res.status >= 400) {
    out.body = await res.json()
    assertValid(errorBody, out.body, `${endpoint.id} error body`)
  } else if (endpoint.responseType === 'json') {
    if (!type.includes('json')) throw new Error(`${endpoint.id}: expected JSON, got ${type || 'no content type'}`)
    out.body = await res.json()
    out.body = assertValid(endpoint.response, out.body, `${endpoint.id} response`)
  } else if (endpoint.responseType === 'none') {
    throw new Error(`${endpoint.id}: expected 204, got ${res.status}`)
  } else if (endpoint.responseType === 'text') {
    out.body = await res.text()
  } else {
    out.body = new Uint8Array(await res.arrayBuffer())
  }
  return out
}

// Like callRoute, for a streaming endpoint. Returns { status, headers,
// events: [{ event, data }], body }: body is the error body when the route
// refused the request (status 400 or more), else null. Options as callRoute,
// plus stopAfter: close the request after this many events.
export async function callStreamRoute(endpoint, handler, { stopAfter, ...opts } = {}) {
  if (!endpoint.events) throw new Error(`${endpoint.id} is not a streaming endpoint.`)
  const res = await send(endpoint, handler, opts)
  const out = { status: res.status, headers: res.headers, events: [], body: null }
  if (res.status >= 400) {
    out.body = assertValid(errorBody, await res.json(), `${endpoint.id} error body`)
    return out
  }
  const type = res.headers.get('content-type') || ''
  if (!type.includes('text/event-stream')) throw new Error(`${endpoint.id}: expected text/event-stream, got ${type || 'no content type'}`)
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (value) buf += dec.decode(value, { stream: true })
    const frames = buf.split('\n\n')
    buf = frames.pop()
    for (const f of frames) {
      const e = parseFrame(f)
      if (!e) continue
      if (!endpoint.events[e.event]) throw new Error(`${endpoint.id}: unknown event ${e.event}`)
      out.events.push({ event: e.event, data: assertValid(endpoint.events[e.event], e.data, `${endpoint.id} ${e.event} event`) })
      if (stopAfter !== undefined && out.events.length >= stopAfter) {
        await reader.cancel()
        return out
      }
    }
    if (done) break
  }
  return out
}

// One text/event-stream frame -> { event, data }, or null for a comment.
export function parseFrame(frame) {
  let event = 'message'
  const data = []
  for (const line of frame.split('\n')) {
    if (line.startsWith(':') || !line) continue
    const i = line.indexOf(':')
    const k = i < 0 ? line : line.slice(0, i)
    const v = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
    if (k === 'event') event = v
    else if (k === 'data') data.push(v)
  }
  return data.length ? { event, data: JSON.parse(data.join('\n')) } : null
}

async function send(endpoint, handler, { params = {}, query = {}, body, headers = {}, session, raw = false } = {}) {
  if (!raw) {
    if (endpoint.params) assertValid(endpoint.params, params, `${endpoint.id} params`)
    // Query values arrive as text, as in a browser.
    const asText = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))
    if (endpoint.query) assertValid(endpoint.query, asText, `${endpoint.id} query`)
    if (endpoint.bodyType === 'json') assertValid(endpoint.body, body, `${endpoint.id} body`)
  }
  const app = createApp()
  if (session !== undefined) app.use(defineEventHandler(event => { event.context.session = session }))
  const router = createRouter()
  const path = endpoint.path.replace(/^\/api/, '')
  router.add(path, handler, endpoint.method.toLowerCase())
  app.use('/api', router.handler)

  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()
  const url = `http://localhost/api${fill(path, params)}${qs ? '?' + qs : ''}`
  const h = { ...headers }
  if (endpoint.changesState && !(STATE_HEADER in h)) h[STATE_HEADER] = '1'
  let reqBody
  if (body !== undefined) {
    if (body instanceof FormData) reqBody = body
    else { reqBody = JSON.stringify(body); h['content-type'] = 'application/json' }
  }
  return toWebHandler(app)(new Request(url, { method: endpoint.method, headers: h, body: reqBody }))
}

export function assertValid(schema, value, what = 'value') {
  const r = s.check(schema, value)
  if (!r.ok) {
    throw new Error(`${what} does not match its schema:\n` + r.errors.map(e => `  ${e.path || '(root)'}: ${e.message}`).join('\n'))
  }
  return r.value
}
