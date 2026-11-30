// The API client behind this.$api (contract: shared/plugins.js).
// this.$api.<module>.<name>(...) for every endpoint in shared/api. It checks
// the request before it goes out, sends X-Boomail: 1, checks the response
// against the endpoint schema, and turns errors into BoomailError. On a 401
// (except from login) it calls onUnauthorized() before it rejects; core uses
// that to clear its stores and go to /login.
//
// Streaming endpoints (responseType 'sse' with events, such as ai.chat) take
// a last options argument { onEvent(name, data), signal }. The response is
// read as text/event-stream; onEvent gets each event, checked against
// endpoint.events. The call resolves when the stream ends, rejects with a
// BoomailError when the route answers an error status (or sends a bad
// event), and with an AbortError when signal aborts (the request closes,
// so the server stops the turn).

import * as s from '#shared/schema.js'
import { MODULES, byId } from '#shared/api/index.js'
import { apiArgs } from '#shared/plugins.js'
import { BoomailError, ERRORS } from '#shared/errors.js'
import { errorBody } from '#shared/api/common.js'

const STATUS_CODES = { 400: 'BAD_REQUEST', 401: 'AUTH_REQUIRED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'UIDVALIDITY_CHANGED', 413: 'TOO_LARGE', 429: 'RATE_LIMITED', 502: 'MAIL_SERVER', 503: 'MAIL_SERVER', 504: 'MAIL_SERVER' }

function check(schema, value, what) {
  const r = s.check(schema, value)
  if (!r.ok) {
    const first = r.errors[0]
    throw new BoomailError('BAD_REQUEST', first.message, { field: first.path || undefined, detail: { what, errors: r.errors } })
  }
  return r.value
}

function queryString(query = {}) {
  const pairs = []
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue
    pairs.push([k, String(v)])
  }
  const qs = new URLSearchParams(pairs).toString()
  return qs ? `?${qs}` : ''
}

// Options:
//   baseURL          the app base URL, for example /boomail/
//   fetch            default globalThis.fetch
//   XMLHttpRequest   used for uploads with onProgress; default globalThis.XMLHttpRequest
//   onUnauthorized   async () => {}, called on a 401
export function createApiClient({ baseURL = '/', fetch: doFetch, XMLHttpRequest: XHR, onUnauthorized = () => {} } = {}) {
  const root = baseURL.replace(/\/+$/, '')
  const fetchFn = doFetch || ((...a) => globalThis.fetch(...a))
  const XhrClass = XHR === undefined ? globalThis.XMLHttpRequest : XHR

  function pathOf(e, params = {}) {
    return root + e.path.replace(/:(\w+)/g, (_, k) => encodeURIComponent(params[k]))
  }

  // Full URL for an endpoint, for <img src> and download links.
  // Keys that name a path parameter (:id) fill it; the rest go in the query.
  function url(id, query = {}) {
    const e = byId[id]
    if (!e) throw new Error(`Unknown endpoint ${id}`)
    const rest = { ...query }
    const path = root + e.path.replace(/:(\w+)/g, (_, k) => {
      const v = rest[k]
      delete rest[k]
      return encodeURIComponent(v)
    })
    return path + queryString(rest)
  }

  async function fail(e, status, body, options) {
    let code = STATUS_CODES[status] || 'INTERNAL'
    let message = `Request failed (${status}).`
    let field, info
    const r = s.check(errorBody, body)
    if (r.ok && Object.hasOwn(ERRORS, r.value.error.code)) {
      code = r.value.error.code
      message = r.value.error.message
      field = r.value.error.field
      info = r.value.error.info
    }
    if (status === 401 && e.id !== 'auth.login' && !options?.noRedirect) await onUnauthorized({ id: e.id, code })
    throw new BoomailError(code, message, { field, info })
  }

  async function parse(e, res, options) {
    if (!res.ok) {
      let body = null
      try { body = await res.json() } catch { /* not JSON */ }
      return fail(e, res.status, body, options)
    }
    if (e.responseType === 'none' || res.status === 204) return undefined
    if (e.responseType === 'text') return res.text()
    if (e.responseType === 'bytes') return res.blob()
    let body
    try {
      body = await res.json()
    } catch {
      throw new BoomailError('INTERNAL', 'The server sent a bad response.')
    }
    const r = s.check(e.response, body)
    if (!r.ok) {
      console.error(`boomail: ${e.id} response does not match its schema`, r.errors)
      throw new BoomailError('INTERNAL', 'The server sent a bad response.', { detail: r.errors })
    }
    return r.value
  }

  async function send(e, target, init, options) {
    let res
    try {
      res = await fetchFn(target, { credentials: 'same-origin', ...init, signal: options?.signal })
    } catch (err) {
      if (err?.name === 'AbortError') throw err
      throw new BoomailError('INTERNAL', 'Cannot reach boomail. Check your connection.', { cause: err })
    }
    return parse(e, res, options)
  }

  function upload(e, files, options = {}) {
    const form = new FormData()
    for (const f of files) form.append('files', f, f.name)
    const target = pathOf(e)
    if (!options.onProgress || !XhrClass) {
      return send(e, target, { method: e.method, headers: { 'x-boomail': '1', accept: 'application/json' }, body: form }, options)
    }
    return new Promise((resolve, reject) => {
      const xhr = new XhrClass()
      xhr.open(e.method, target)
      xhr.withCredentials = true
      xhr.setRequestHeader('x-boomail', '1')
      xhr.setRequestHeader('accept', 'application/json')
      xhr.upload.onprogress = ev => options.onProgress(ev.loaded, ev.lengthComputable ? ev.total : files.reduce((n, f) => n + (f.size || 0), 0))
      xhr.onerror = () => reject(new BoomailError('INTERNAL', 'Cannot reach boomail. Check your connection.'))
      xhr.onabort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
      xhr.onload = () => {
        const text = xhr.responseText
        const res = {
          ok: xhr.status >= 200 && xhr.status < 300,
          status: xhr.status,
          json: async () => JSON.parse(text),
          text: async () => text,
          blob: async () => new Blob([text])
        }
        parse(e, res, options).then(resolve, reject)
      }
      options.signal?.addEventListener('abort', () => xhr.abort())
      xhr.send(form)
    })
  }

  function call(e, args) {
    const names = apiArgs(e)
    if (e.bodyType === 'multipart') return upload(e, Array.from(args[0] || []), args[1] || {})
    const named = {}
    names.forEach((n, i) => { named[n] = args[i] })
    const options = args[names.length] || {}
    if (e.params) check(e.params, named.params ?? {}, `${e.id} params`)
    if (e.query) check(e.query, named.query ?? {}, `${e.id} query`)
    if (e.bodyType === 'json') check(e.body, named.body, `${e.id} body`)
    const headers = { accept: 'application/json', 'x-boomail': '1' }
    const init = { method: e.method, headers }
    if (e.bodyType === 'json') {
      headers['content-type'] = 'application/json'
      init.body = JSON.stringify(named.body)
    }
    return send(e, pathOf(e, named.params) + queryString(named.query), init, options)
  }

  async function stream(e, args) {
    const names = apiArgs(e)
    const named = {}
    names.forEach((n, i) => { named[n] = args[i] })
    const options = args[names.length] || {}
    if (e.params) check(e.params, named.params ?? {}, `${e.id} params`)
    if (e.query) check(e.query, named.query ?? {}, `${e.id} query`)
    const headers = { accept: 'text/event-stream', 'x-boomail': '1' }
    const init = { method: e.method, headers, credentials: 'same-origin', signal: options.signal, cache: 'no-store' }
    if (e.bodyType === 'json') {
      init.body = JSON.stringify(check(e.body, named.body, `${e.id} body`))
      headers['content-type'] = 'application/json'
    }
    const aborted = () => options.signal?.aborted
    let res
    try {
      res = await fetchFn(pathOf(e, named.params) + queryString(named.query), init)
    } catch (err) {
      if (err?.name === 'AbortError' || aborted()) throw abortError()
      throw new BoomailError('INTERNAL', 'Cannot reach boomail. Check your connection.', { cause: err })
    }
    if (!res.ok) {
      let body = null
      try { body = await res.json() } catch { /* not JSON */ }
      return fail(e, res.status, body, options)
    }
    if (!res.body?.getReader) throw new BoomailError('INTERNAL', 'The server sent a bad response.')
    const reader = res.body.getReader()
    const onAbort = () => { reader.cancel().catch(() => {}) }
    options.signal?.addEventListener?.('abort', onAbort)
    let handlerError = null
    try {
      await readEvents(reader, frame => {
        const schema = e.events[frame.event]
        let data
        try { data = JSON.parse(frame.data) } catch { data = undefined }
        const r = schema ? s.check(schema, data) : { ok: false, errors: [{ path: '', message: `unknown event ${frame.event}` }] }
        if (!r.ok) {
          console.error(`boomail: ${e.id} sent a bad ${frame.event} event`, r.errors)
          throw new BoomailError('INTERNAL', 'The server sent a bad response.', { detail: r.errors })
        }
        if (aborted()) return
        try {
          options.onEvent?.(frame.event, r.value)
        } catch (err) {
          handlerError = err
          throw err
        }
      }, aborted)
    } catch (err) {
      if (aborted()) throw abortError()
      await reader.cancel().catch(() => {})
      // A bad event or onEvent's own error as they are; else the network.
      if (err instanceof BoomailError || err === handlerError) throw err
      throw new BoomailError('INTERNAL', 'The connection to boomail was lost.', { cause: err })
    } finally {
      options.signal?.removeEventListener?.('abort', onAbort)
    }
    if (aborted()) throw abortError()
  }

  const api = { url }
  for (const [mod, defs] of Object.entries(MODULES)) {
    api[mod] = {}
    for (const e of Object.values(defs)) {
      if (!e || typeof e.method !== 'string') continue
      if (e.responseType === 'sse') {
        if (e.events) api[mod][e.id.split('.')[1]] = async (...args) => stream(e, args)
        continue
      }
      api[mod][e.id.split('.')[1]] = async (...args) => call(e, args)
    }
  }
  return api
}

function abortError() {
  return typeof DOMException === 'function'
    ? new DOMException('The request was aborted.', 'AbortError')
    : Object.assign(new Error('The request was aborted.'), { name: 'AbortError' })
}

// Parses text/event-stream from a stream reader of bytes. Calls
// onFrame({ event, data }) for each event with data ('message' when the
// frame has no event line). Comments (": ping"), id and retry lines are
// skipped; a frame cut off by the end of the stream is dropped, as in
// EventSource. Stops early when stop() turns true.
export async function readEvents(reader, onFrame, stop = () => false) {
  const dec = new TextDecoder()
  let buf = ''
  const flush = () => {
    buf = buf.replace(/\r\n?/g, '\n')
    let i
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const frame = parseFrame(buf.slice(0, i))
      buf = buf.slice(i + 2)
      if (frame) onFrame(frame)
      if (stop()) return true
    }
    return false
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (value) buf += dec.decode(value, { stream: true })
    // Keep a lone \r at the end: it may be the first half of \r\n.
    const tail = buf.endsWith('\r') ? '\r' : ''
    if (tail) buf = buf.slice(0, -1)
    if (flush()) return
    buf += tail
    if (done) {
      buf += dec.decode()
      return
    }
  }
}

// One frame's lines -> { event, data } or null (only comments, no data).
export function parseFrame(text) {
  let event = 'message'
  const data = []
  for (const line of text.split('\n')) {
    if (!line || line.startsWith(':')) continue
    const i = line.indexOf(':')
    const k = i < 0 ? line : line.slice(0, i)
    const v = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
    if (k === 'event') event = v || 'message'
    else if (k === 'data') data.push(v)
  }
  return data.length ? { event, data: data.join('\n') } : null
}
