// Contract tests for GET /api/messages and POST /api/messages/actions.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { callRoute, setServerStubs } from '#test/contract.js'
import { list, actions } from '#shared/api/mail.js'

// test/setup.js loads core's server utils when they exist, and a route
// binds defineApiRoute (with core's useSession) when it is imported. Put
// the stubs in place first, then import the routes.
let listRoute, actionsRoute
beforeAll(async () => {
  setServerStubs()
  listRoute = (await import('../../server/api/messages.get.js')).default
  actionsRoute = (await import('../../server/api/messages/actions.post.js')).default
})

const FLAGS = { seen: false, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }

function row(uid, extra = {}) {
  return {
    uid, from: [{ name: `Sender ${uid}`, address: `s${uid}@example.com` }], to: [], cc: [],
    subject: `Message ${uid}`, date: `2026-11-${String((uid % 28) + 1).padStart(2, '0')}T10:00:00Z`,
    size: 1000 + uid, flags: { ...FLAGS }, depth: 0, ...extra
  }
}

// A tiny in-memory store: folder -> rows. Sorted by uid, desc when dir is desc.
function makeStore(folders) {
  const calls = []
  const store = {
    calls,
    async listMessages(folder, opts) {
      calls.push(['listMessages', folder, opts])
      const rows = folders[folder]
      if (!rows) throw Object.assign(new Error('nf'), { code: 'NOT_FOUND' })
      const sorted = [...rows].sort((a, b) => opts.dir === 'asc' ? a.uid - b.uid : b.uid - a.uid)
      const start = (opts.page - 1) * opts.size
      return { uidValidity: 7, total: rows.length, messages: sorted.slice(start, start + opts.size) }
    },
    async moveMessages(folder, uids, target) {
      calls.push(['moveMessages', folder, uids, target])
      return { uids: uids.map((u, i) => 1000 + i) }
    },
    async copyMessages(folder, uids, target) {
      calls.push(['copyMessages', folder, uids, target])
      return { uids: uids.map((u, i) => 2000 + i) }
    },
    async deleteMessages(folder, uids) { calls.push(['deleteMessages', folder, uids]) },
    async setFlags(folder, uids, change) { calls.push(['setFlags', folder, uids, change]) }
  }
  return store
}

describe('GET /api/messages', () => {
  let store
  beforeEach(() => {
    store = makeStore({ INBOX: Array.from({ length: 120 }, (_, i) => row(i + 1)) })
    setServerStubs({ mailStore: store })
  })

  it('returns the first page with defaults', async () => {
    const res = await callRoute(list, listRoute, { query: { folder: 'INBOX' } })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ folder: 'INBOX', uidValidity: 7, total: 120, page: 1, size: 50, threaded: false })
    expect(res.body.messages).toHaveLength(50)
    expect(res.body.messages[0].uid).toBe(120)
    expect(store.calls[0]).toEqual(['listMessages', 'INBOX', { sort: 'date', dir: 'desc', page: 1, size: 50, thread: false, q: '' }])
  })

  it('passes sort, dir, page, size, thread and the quick filter to the adapter', async () => {
    const res = await callRoute(list, listRoute, { query: { folder: 'INBOX', sort: 'subject', dir: 'asc', page: 3, size: 50, thread: true, q: 'pears' } })
    expect(res.status).toBe(200)
    expect(res.body.threaded).toBe(true)
    expect(res.body.page).toBe(3)
    expect(res.body.messages.map(m => m.uid)).toEqual(Array.from({ length: 20 }, (_, i) => 101 + i))
    expect(store.calls[0][2]).toEqual({ sort: 'subject', dir: 'asc', page: 3, size: 50, thread: true, q: 'pears' })
  })

  it('takes page sizes of 200', async () => {
    const res = await callRoute(list, listRoute, { query: { folder: 'INBOX', size: 200 } })
    expect(res.body.messages).toHaveLength(120)
  })

  it('rejects a bad sort field and a page size over 1000', async () => {
    let res = await callRoute(list, listRoute, { query: { folder: 'INBOX', sort: 'color' }, raw: true })
    expect(res.status).toBe(400)
    expect(res.body.error.field).toBe('sort')
    res = await callRoute(list, listRoute, { query: { folder: 'INBOX', size: 1001 }, raw: true })
    expect(res.status).toBe(400)
  })

  it('needs a folder', async () => {
    const res = await callRoute(list, listRoute, { query: {}, raw: true })
    expect(res.status).toBe(400)
    expect(res.body.error.field).toBe('folder')
  })

  it('needs a session', async () => {
    const res = await callRoute(list, listRoute, { query: { folder: 'INBOX' }, session: null })
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('AUTH_REQUIRED')
  })

  it('passes NOT_FOUND through', async () => {
    const { BoomailError } = await import('#shared/errors.js')
    setServerStubs({ mailStore: { listMessages: async () => { throw new BoomailError('NOT_FOUND', 'No such folder.') } } })
    const res = await callRoute(list, listRoute, { query: { folder: 'Nope' } })
    expect(res.status).toBe(404)
  })
})

describe('POST /api/messages/actions', () => {
  let store
  beforeEach(() => {
    store = makeStore({
      INBOX: Array.from({ length: 10 }, (_, i) => row(i + 1)),
      'INBOX.Trash': [row(1)],
      Big: Array.from({ length: 1200 }, (_, i) => row(i + 1))
    })
    setServerStubs({ mailStore: store })
  })

  const call = body => callRoute(actions, actionsRoute, { body })

  it('moves messages and returns the neighbours in list order', async () => {
    const res = await call({ folder: 'INBOX', uids: [7], action: 'move', target: 'Projects' })
    expect(res.status).toBe(200)
    // desc by uid: 10 9 8 [7] 6 5 ...
    expect(res.body).toEqual({ count: 1, next: 6, previous: 8 })
    expect(store.calls.at(-1)).toEqual(['moveMessages', 'INBOX', [7], 'Projects'])
  })

  it('skips the uids acted on when it finds the neighbours', async () => {
    const res = await call({ folder: 'INBOX', uids: [8, 6, 7], action: 'delete' })
    expect(res.body).toEqual({ count: 3, next: 5, previous: 9 })
    expect(store.calls.at(-1)).toEqual(['deleteMessages', 'INBOX', [8, 6, 7]])
  })

  it('uses the given sort direction', async () => {
    const res = await call({ folder: 'INBOX', uids: [7], action: 'seen', dir: 'asc' })
    expect(res.body).toEqual({ count: 1, next: 8, previous: 6 })
  })

  it('returns null neighbours at the ends', async () => {
    let res = await call({ folder: 'INBOX', uids: [10], action: 'flag' })
    expect(res.body).toEqual({ count: 1, next: 9, previous: null })
    res = await call({ folder: 'INBOX', uids: [1], action: 'flag' })
    expect(res.body).toEqual({ count: 1, next: null, previous: 2 })
    res = await call({ folder: 'INBOX.Trash', uids: [1], action: 'delete' })
    expect(res.body).toEqual({ count: 1, next: null, previous: null })
  })

  it('finds neighbours past the first page and stops reading once it has them', async () => {
    const res = await call({ folder: 'Big', uids: [600], action: 'seen' })
    expect(res.body).toEqual({ count: 1, next: 599, previous: 601 })
    expect(store.calls.filter(c => c[0] === 'listMessages')).toHaveLength(2)
  })

  it('maps flag actions to setFlags', async () => {
    const want = {
      seen: { add: ['seen'] }, unseen: { remove: ['seen'] },
      flag: { add: ['flagged'] }, unflag: { remove: ['flagged'] }
    }
    for (const [action, change] of Object.entries(want)) {
      await call({ folder: 'INBOX', uids: [2, 3], action })
      expect(store.calls.at(-1)).toEqual(['setFlags', 'INBOX', [2, 3], change])
    }
  })

  it('copies to a target', async () => {
    const res = await call({ folder: 'INBOX', uids: [3], action: 'copy', target: 'Biz' })
    expect(res.body.count).toBe(1)
    expect(store.calls.at(-1)).toEqual(['copyMessages', 'INBOX', [3], 'Biz'])
  })

  it('needs a target for move and copy, and not the same folder', async () => {
    let res = await call({ folder: 'INBOX', uids: [3], action: 'move' })
    expect(res.status).toBe(400)
    expect(res.body.error.field).toBe('target')
    res = await call({ folder: 'INBOX', uids: [3], action: 'copy', target: 'INBOX' })
    expect(res.status).toBe(400)
    expect(store.calls.some(c => c[0] === 'copyMessages')).toBe(false)
  })

  it('rejects an unknown action and an empty uid list', async () => {
    let res = await callRoute(actions, actionsRoute, { body: { folder: 'INBOX', uids: [1], action: 'purge' }, raw: true })
    expect(res.status).toBe(400)
    res = await callRoute(actions, actionsRoute, { body: { folder: 'INBOX', uids: [], action: 'seen' }, raw: true })
    expect(res.status).toBe(400)
  })

  it('needs the X-Boomail header', async () => {
    const res = await callRoute(actions, actionsRoute, { body: { folder: 'INBOX', uids: [1], action: 'seen' }, headers: { 'x-boomail': '0' } })
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('CSRF')
  })
})
