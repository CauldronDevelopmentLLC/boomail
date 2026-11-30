// Upload limits: request size cap before and while reading, per-session file
// count and total size.

import { describe, it, expect, beforeEach } from 'vitest'
import { createApp, toWebHandler, defineEventHandler } from 'h3'
import { callRoute, setServerStubs } from '#test/contract.js'
import { upload } from '#shared/api/compose.js'
import uploadRoute from '../../server/api/attachments/index.post.js'
import {
  readCappedBody, parseFiles, checkSessionRoom, MAX_REQUEST_BYTES, MAX_SESSION_BYTES, MAX_SESSION_FILES
} from '../../server/lib/upload-limits.js'

// Runs readCappedBody(event, cap) on a request and reports what happened.
async function read(request, cap) {
  let seen = null
  const app = createApp()
  app.use(defineEventHandler(async event => {
    try {
      seen = { bytes: (await readCappedBody(event, cap)).length }
    } catch (err) {
      seen = { code: err.code, message: err.message }
    }
    return 'ok'
  }))
  await toWebHandler(app)(request)
  return seen
}

// A body stream that counts how many bytes the server pulled.
function counted(chunks) {
  const state = { pulled: 0 }
  let i = 0
  const stream = new ReadableStream({
    pull(c) {
      if (i >= chunks) return c.close()
      i++
      state.pulled += 1000
      c.enqueue(new Uint8Array(1000))
    }
  })
  return { stream, state }
}

describe('readCappedBody', () => {
  it('reads a body under the cap', async () => {
    const r = await read(new Request('http://x/', { method: 'POST', body: new Uint8Array(500) }), 1000)
    expect(r).toEqual({ bytes: 500 })
  })

  it('refuses a declared Content-Length over the cap without reading', async () => {
    const { stream, state } = counted(100)
    const req = new Request('http://x/', { method: 'POST', body: stream, duplex: 'half', headers: { 'content-length': '100000' } })
    const r = await read(req, 5000)
    expect(r.code).toBe('TOO_LARGE')
    expect(state.pulled).toBeLessThanOrEqual(2000) // at most what the stream buffered ahead
  })

  it('cuts off a stream that grows past the cap', async () => {
    const { stream, state } = counted(1000) // 1 MB, no Content-Length
    const r = await read(new Request('http://x/', { method: 'POST', body: stream, duplex: 'half' }), 5000)
    expect(r.code).toBe('TOO_LARGE')
    expect(r.message).toContain('at most')
    expect(state.pulled).toBeLessThan(10000)
  })

  it('caps one request at about 41 MB', () => {
    expect(MAX_REQUEST_BYTES).toBeGreaterThan(40960000)
    expect(MAX_REQUEST_BYTES).toBeLessThan(42.5e6)
  })
})

describe('parseFiles', () => {
  it('needs multipart form data', async () => {
    await expect(parseFiles(new Uint8Array(0), 'application/json')).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'files' })
    await expect(parseFiles(new TextEncoder().encode('junk'), 'multipart/form-data; boundary=x')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})

describe('checkSessionRoom', () => {
  const files = n => Array.from({ length: n }, () => ({ size: 1 }))

  it(`allows at most ${MAX_SESSION_FILES} files`, () => {
    expect(() => checkSessionRoom(files(48), [1, 1])).not.toThrow()
    expect(() => checkSessionRoom(files(49), [1, 1])).toThrow(expect.objectContaining({ code: 'TOO_LARGE', field: 'files' }))
    expect(() => checkSessionRoom(files(50))).toThrow(/at most 50 attachments/)
  })

  it('allows at most 80 MB in all and says how much is left', () => {
    expect(MAX_SESSION_BYTES).toBe(81920000)
    expect(() => checkSessionRoom([{ size: 60e6 }], [20e6])).not.toThrow()
    expect(() => checkSessionRoom([{ size: 60e6 }], [22e6])).toThrow(/total at most 80 MB\. .* left/)
  })
})

describe('POST /api/attachments limits', () => {
  let stubs
  beforeEach(() => { stubs = setServerStubs() })

  const form = (...sizes) => {
    const fd = new FormData()
    sizes.forEach((n, i) => fd.append('files', new Blob([new Uint8Array(n)]), `f${i}.bin`))
    return fd
  }

  it('refuses a body over the request cap', async () => {
    const res = await callRoute(upload, uploadRoute, { body: form(MAX_REQUEST_BYTES + 10) })
    expect(res.status).toBe(413)
    expect(res.body.error).toMatchObject({ code: 'TOO_LARGE', field: 'files' })
    expect(stubs.uploads.size).toBe(0)
  })

  it('refuses the 51st file and stores none of the request', async () => {
    const u = stubs.useUploads({})
    for (let i = 0; i < 49; i++) u.add({ name: `a${i}`, type: '', data: new Uint8Array(1) })
    const res = await callRoute(upload, uploadRoute, { body: form(1, 1) })
    expect(res.status).toBe(413)
    expect(res.body.error.message).toContain('at most 50 attachments')
    expect(stubs.uploads.size).toBe(49)
    expect((await callRoute(upload, uploadRoute, { body: form(1) })).status).toBe(200)
  })

  it('refuses before reading when the session is full', async () => {
    const u = stubs.useUploads({})
    for (let i = 0; i < 50; i++) u.add({ name: `a${i}`, type: '', data: new Uint8Array(1) })
    const res = await callRoute(upload, uploadRoute, { body: form(1) })
    expect(res.body.error.code).toBe('TOO_LARGE')
  })

  it('refuses uploads past 80 MB per session', async () => {
    stubs.useUploads({}).add({ name: 'big', type: '', data: new Uint8Array(60e6) })
    const res = await callRoute(upload, uploadRoute, { body: form(25e6) })
    expect(res.status).toBe(413)
    expect(res.body.error.message).toContain('80 MB')
    expect(stubs.uploads.size).toBe(1)
  })

  it('makes room again when uploads are removed', async () => {
    const u = stubs.useUploads({})
    const big = u.add({ name: 'big', type: '', data: new Uint8Array(60e6) })
    u.remove(big.id)
    expect((await callRoute(upload, uploadRoute, { body: form(25e6) })).status).toBe(200)
  })
})
