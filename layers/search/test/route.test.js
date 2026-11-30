// Contract tests: GET /api/search output is checked against shared/api.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { callRoute, setServerStubs } from '#test/contract.js'
import { search } from '#shared/api/search.js'
import { BoomailError } from '#shared/errors.js'
import { row } from './fixtures.js'

const UIDS = Array.from({ length: 25 }, (_, i) => 100 - i) // newest first
let calls, handler

function stubs(overrides = {}) {
  calls = { search: [], summaries: [] }
  setServerStubs({
    mailStore: {
      search: async (folder, opts) => {
        calls.search.push([folder, opts])
        if (folder === 'Nope') throw new BoomailError('NOT_FOUND', 'No such folder.')
        return { uidValidity: 9, uids: opts.q === 'none' ? [] : UIDS }
      },
      summaries: async (folder, uids) => {
        calls.summaries.push([folder, uids])
        // uid 99 went away between the search and the fetch
        return { uidValidity: 9, messages: uids.filter(u => u !== 99).map(u => row(u, { subject: `Message ${u}` })) }
      },
      ...overrides
    }
  })
}

describe('GET /api/search', () => {
  // Import the route after the stubs are on globalThis, so it wraps itself
  // with the stub defineApiRoute whatever core's server/utils define.
  beforeAll(async () => {
    stubs()
    handler = (await import('../server/api/search.get.js')).default
  })
  beforeEach(() => stubs())

  it('returns the first page with defaults', async () => {
    const res = await callRoute(search, handler, { query: { folder: 'INBOX', q: 'apples' } })
    expect(res.status).toBe(200)
    expect(calls.search).toEqual([['INBOX', { q: 'apples', where: 'all', filter: '' }]])
    expect(res.body).toMatchObject({ folder: 'INBOX', uidValidity: 9, total: 25, page: 1, size: 50, threaded: false })
    expect(calls.summaries).toEqual([['INBOX', UIDS]])
    expect(res.body.messages.map(m => m.uid)).toEqual(UIDS.filter(u => u !== 99))
  })

  it('pages through the uids and fetches only that page', async () => {
    const res = await callRoute(search, handler, { query: { folder: 'INBOX', q: 'x', where: 'subject', page: 3, size: 10 } })
    expect(res.status).toBe(200)
    expect(calls.search[0][1]).toEqual({ q: 'x', where: 'subject', filter: '' })
    expect(res.body.messages.map(m => m.uid)).toEqual(UIDS.slice(20))
    expect(calls.summaries).toEqual([['INBOX', UIDS.slice(20)]])
    expect(res.body.messages[0].subject).toBe('Message 80')
  })

  it('returns an empty page past the end', async () => {
    const res = await callRoute(search, handler, { query: { folder: 'INBOX', q: 'x', page: 9, size: 10 } })
    expect(res.body).toMatchObject({ total: 25, page: 9, messages: [] })
  })

  it('returns no rows when nothing matches', async () => {
    const res = await callRoute(search, handler, { query: { folder: 'INBOX', q: 'none' } })
    expect(res.body).toMatchObject({ total: 0, messages: [] })
    expect(calls.summaries).toEqual([])
  })

  it('rejects an empty q and a bad where', async () => {
    let res = await callRoute(search, handler, { query: { folder: 'INBOX', q: '' }, raw: true })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'q' })
    res = await callRoute(search, handler, { query: { folder: 'INBOX', q: 'a', where: 'bcc' }, raw: true })
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'where' })
  })

  it('passes NOT_FOUND through for an unknown folder', async () => {
    const res = await callRoute(search, handler, { query: { folder: 'Nope', q: 'a' } })
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
  })

  it('needs a session', async () => {
    const res = await callRoute(search, handler, { query: { folder: 'INBOX', q: 'a' }, session: null })
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('AUTH_REQUIRED')
  })
})

describe('GET /api/search/with', () => {
  it('lists mail with an address from every folder, newest first, in the contract shape', async () => {
    const { withWho } = await import('#shared/api/search.js')
    const flags = { seen: true, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }
    const m = (uid, date, from, to) => ({ uid, date, subject: `m${uid}`, size: 1, flags, depth: 0, from: [{ name: '', address: from }], to: [{ name: '', address: to }], cc: [] })
    const mail = {
      INBOX: [m(1, '2026-11-01T10:00:00.000Z', 'ann@example.com', 'test@example.com')],
      'INBOX.Sent': [m(7, '2026-11-02T10:00:00.000Z', 'test@example.com', 'ann@example.com')]
    }
    setServerStubs({
      mailStore: {
        listFolders: async () => ({
          delimiter: '.',
          folders: [
            { path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 1, unseen: 0, subscribed: true, noSelect: false },
            { path: 'INBOX.Sent', name: 'Sent', parent: 'INBOX', level: 1, role: 'sent', total: 1, unseen: 0, subscribed: true, noSelect: false }
          ]
        }),
        search: async folder => ({ uidValidity: 1, uids: mail[folder].map(x => x.uid) }),
        summaries: async (folder, uids) => ({ uidValidity: 1, messages: mail[folder].filter(x => uids.includes(x.uid)) })
      }
    })
    const h = (await import('../server/api/search/with.get.js')).default
    const res = await callRoute(withWho, h, { query: { who: 'Ann@Example.com' } })
    expect(res.status).toBe(200)
    expect(res.body.messages.map(x => [x.folder, x.uid, x.incoming])).toEqual([['INBOX.Sent', 7, false], ['INBOX', 1, true]])
    const bad = await callRoute(withWho, h, { query: { who: 'nobody' } })
    expect(bad.status).toBe(400)
    expect(bad.body.error.field).toBe('who')
  })
})
