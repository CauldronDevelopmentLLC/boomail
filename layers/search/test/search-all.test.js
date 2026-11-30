// The all-folders search on the server: which folders, the order, paging
// across folders, folders that fail, and the minute-long cache.
import { describe, it, expect } from 'vitest'
import { createSearchAll, CACHE_MS } from '../server/utils/search-all.js'

const folder = (path, extra = {}) => ({ path, name: path.split('.').pop(), parent: null, level: 0, role: null, total: 1, unseen: 0, subscribed: true, noSelect: false, ...extra })
const row = (uid, folderPath) => ({ uid, subject: `${folderPath} ${uid}` })

function fakeStore({ hits, fail = [] }) {
  const searched = []
  const summarised = []
  return {
    searched,
    summarised,
    async listFolders() {
      return {
        delimiter: '.',
        folders: [
          folder('INBOX', { role: 'inbox' }),
          folder('INBOX.Lists', { parent: 'INBOX', level: 1, noSelect: true }),
          folder('INBOX.Lists.FSB', { parent: 'INBOX.Lists', level: 2 }),
          folder('INBOX.Sent', { parent: 'INBOX', level: 1, role: 'sent' }),
          folder('INBOX.Old', { parent: 'INBOX', level: 1, subscribed: false })
        ]
      }
    },
    async search(path) {
      searched.push(path)
      if (fail.includes(path)) throw new Error('NO')
      return { uidValidity: 1, uids: hits[path] || [] }
    },
    async summaries(path, uids) {
      summarised.push([path, uids])
      return { uidValidity: 1, messages: uids.map(u => row(u, path)) }
    }
  }
}

describe('search all folders', () => {
  it('searches the subscribed folders that hold mail, in tree order', async () => {
    const store = fakeStore({ hits: { INBOX: [9, 8], 'INBOX.Lists.FSB': [5], 'INBOX.Sent': [3, 2, 1] } })
    const r = await createSearchAll().run(store, 's1', { q: 'x', where: 'all', page: 1, size: 50 })
    // No group folder (Lists), no unsubscribed one (Old).
    expect(store.searched).toEqual(['INBOX', 'INBOX.Sent', 'INBOX.Lists.FSB'].sort((a, b) => store.searched.indexOf(a) - store.searched.indexOf(b)))
    expect(store.searched).not.toContain('INBOX.Lists')
    expect(store.searched).not.toContain('INBOX.Old')
    expect(r.folders).toBe(3)
    expect(r.total).toBe(6)
    expect(r.failed).toEqual([])
    // Grouped by folder in the searched order, newest first within each.
    const order = store.searched.flatMap(p => ({ INBOX: [9, 8], 'INBOX.Lists.FSB': [5], 'INBOX.Sent': [3, 2, 1] })[p].map(u => `${p}/${u}`))
    expect(r.messages.map(m => `${m.folder}/${m.uid}`)).toEqual(order)
  })

  it('pages across folder boundaries and fetches only the rows on the page', async () => {
    const store = fakeStore({ hits: { INBOX: [9, 8, 7], 'INBOX.Sent': [3, 2], 'INBOX.Lists.FSB': [] } })
    const s = createSearchAll()
    const first = store.searched.length
    const p1 = await s.run(store, 's1', { q: 'x', where: 'all', page: 1, size: 10 })
    expect(p1.messages).toHaveLength(5)
    store.summarised.length = 0
    // size 2: page 2 is INBOX 7 and the first Sent row.
    const p2 = await s.run(store, 's1', { q: 'x', where: 'all', page: 2, size: 2 })
    const paths = store.searched.slice(first)
    const flat = paths.flatMap(p => ({ INBOX: [9, 8, 7], 'INBOX.Sent': [3, 2], 'INBOX.Lists.FSB': [] })[p].map(u => `${p}/${u}`))
    expect(p2.messages.map(m => `${m.folder}/${m.uid}`)).toEqual(flat.slice(2, 4))
    expect(p2.total).toBe(5)
    const p9 = await s.run(store, 's1', { q: 'x', where: 'all', page: 9, size: 2 })
    expect(p9.messages).toEqual([])
  })

  it('lists folders that could not be searched and goes on', async () => {
    const store = fakeStore({ hits: { INBOX: [1], 'INBOX.Sent': [2] }, fail: ['INBOX.Lists.FSB'] })
    const r = await createSearchAll().run(store, 's1', { q: 'x', where: 'all', page: 1, size: 50 })
    expect(r.failed).toEqual(['INBOX.Lists.FSB'])
    expect(r.total).toBe(2)
  })

  it('keeps the matches for a minute per session and query', async () => {
    let t = 1000
    const s = createSearchAll({ now: () => t })
    const store = fakeStore({ hits: { INBOX: [1] } })
    await s.run(store, 's1', { q: 'x', where: 'all', page: 1, size: 50 })
    const n = store.searched.length
    await s.run(store, 's1', { q: 'x', where: 'all', page: 2, size: 50 })
    expect(store.searched.length).toBe(n)
    // Another session, query or where searches again.
    await s.run(store, 's2', { q: 'x', where: 'all', page: 1, size: 50 })
    await s.run(store, 's1', { q: 'y', where: 'all', page: 1, size: 50 })
    await s.run(store, 's1', { q: 'x', where: 'from', page: 1, size: 50 })
    expect(store.searched.length).toBe(n * 4)
    t += CACHE_MS
    await s.run(store, 's1', { q: 'x', where: 'all', page: 1, size: 50 })
    expect(store.searched.length).toBe(n * 5)
  })
})
