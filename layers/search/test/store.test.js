import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import { createSearchStore, runSearch, normalizeQuery, sameQuery, clearSearch, pageCount, routeQuery } from '../stores/search.js'
import { resultPage } from './fixtures.js'

describe('search store', () => {
  it('normalizeQuery fills defaults and drops an empty q', () => {
    expect(normalizeQuery({})).toBeNull()
    expect(normalizeQuery({ q: '   ' })).toBeNull()
    expect(normalizeQuery({ q: ' hi ', where: 'bcc' }, 'Inbox')).toEqual({ folder: 'Inbox', all: false, q: 'hi', where: 'all' })
    expect(normalizeQuery({ q: 'a', where: 'from', folder: 'X' })).toEqual({ folder: 'X', all: false, q: 'a', where: 'from' })
    // all=1 (from the URL) or all: true (from the form): every folder, no folder path.
    expect(normalizeQuery({ q: 'a', all: '1', folder: 'X' })).toEqual({ folder: '', all: true, q: 'a', where: 'all' })
    expect(normalizeQuery({ q: 'a', all: true })).toEqual({ folder: '', all: true, q: 'a', where: 'all' })
    expect(sameQuery({ folder: '', all: true, q: 'b', where: 'all' }, { folder: 'A', q: 'b', where: 'all' })).toBe(false)
    expect(routeQuery({ folder: '', all: true, q: 'b', where: 'all' }, 2)).toEqual({ all: '1', q: 'b', where: 'all', page: 2 })
    expect(routeQuery({ folder: 'A', all: false, q: 'b', where: 'all' }, 1)).toEqual({ folder: 'A', q: 'b', where: 'all', page: undefined })
    expect(sameQuery({ folder: 'A', q: 'b', where: 'all' }, { folder: 'A', q: 'b', where: 'all' })).toBe(true)
    expect(sameQuery(null, null)).toBe(false)
  })

  it('runs an all-folders search through search.all', async () => {
    const calls = []
    const stubs = createPluginStubs({
      reactive,
      api: {
        'search.search': () => { throw new Error('not this one') },
        'search.all': q => { calls.push(q); return { total: 1, page: 1, size: 50, folders: 3, failed: [], messages: [] } }
      }
    })
    const store = createSearchStore()
    const r = await runSearch(stubs.$api, { folder: '', all: true, q: 'apples', where: 'all' }, { page: 1, size: 50 }, store)
    expect(r.folders).toBe(3)
    expect(calls).toEqual([{ q: 'apples', where: 'all', filter: '', fresh: false, page: 1, size: 50 }])
  })

  it('runs a search and keeps the page', async () => {
    const stubs = createPluginStubs({ reactive, api: { 'search.search': q => resultPage({ page: q.page, size: q.size }) } })
    const store = createSearchStore()
    const query = { folder: 'INBOX', q: 'apples', where: 'subject' }
    const p = runSearch(stubs.$api, query, { page: 2, size: 10 }, store)
    expect(store.loading).toBe(true)
    await p
    expect(store.loading).toBe(false)
    expect(store.result.page).toBe(2)
    expect(store.query).toEqual(query)
    expect(pageCount(store)).toBe(3)
    expect(stubs.calls[0].args[0]).toMatchObject({ ...query, page: 2, size: 10 })
    clearSearch(store)
    expect(store.result).toBeNull()
  })

  it('stores the error', async () => {
    const stubs = createPluginStubs({ reactive, api: { 'search.search': () => { throw apiError('NOT_FOUND', 'No such folder.') } } })
    const store = createSearchStore()
    expect(await runSearch(stubs.$api, { folder: 'X', q: 'a', where: 'all' }, {}, store)).toBeNull()
    expect(store.error.code).toBe('NOT_FOUND')
    expect(store.loading).toBe(false)
  })

  it('a newer search wins over an older one', async () => {
    const resolvers = []
    const stubs = createPluginStubs({
      reactive,
      api: { 'search.search': q => new Promise(r => resolvers.push(() => r(resultPage({ total: q.q === 'old' ? 5 : 7 })))) }
    })
    const store = createSearchStore()
    const a = runSearch(stubs.$api, { folder: 'INBOX', q: 'old', where: 'all' }, {}, store)
    const b = runSearch(stubs.$api, { folder: 'INBOX', q: 'new', where: 'all' }, {}, store)
    resolvers[1]()
    await b
    resolvers[0]()
    expect(await a).toBeNull()
    expect(store.result.total).toBe(7)
    expect(store.query.q).toBe('new')
  })
})
