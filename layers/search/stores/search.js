// Search state, shared by the search page and its components. Plain
// reactive() store, so the last results are still there when the user opens
// a message and comes back.
//
//   import { searchStore, runSearch } from '#layers/search/stores/search.js'
//   await runSearch(this.$api, { folder: 'INBOX', q: 'apples', where: 'all' }, { page: 2, size: 50 })

import { reactive } from 'vue'
import { WHERE } from '#shared/api/search.js'

export function createSearchStore() {
  return reactive({
    query: null, // { folder, all, q, where } of the last search; all: every folder (folder '')
    page: 1,
    size: 50,
    result: null, // the last page (shared/api/mail.js page)
    loading: false,
    error: null // the BoomailError of the last search
  })
}

export const searchStore = createSearchStore()

const controllers = new WeakMap()

// The query as the route gives it, with defaults. null when there is no q.
export function normalizeQuery(q = {}, defaultFolder = 'INBOX') {
  const text = typeof q.q === 'string' ? q.q.trim() : ''
  if (!text) return null
  const all = q.all === true || q.all === '1'
  return {
    folder: all ? '' : typeof q.folder === 'string' && q.folder ? q.folder : defaultFolder,
    all,
    q: text.slice(0, 1000),
    where: WHERE.includes(q.where) ? q.where : 'all'
  }
}

export const sameQuery = (a, b) => !!a && !!b && !!a.all === !!b.all && a.folder === b.folder && a.q === b.q && a.where === b.where

// The route query for a search: all=1 instead of a folder for every folder.
export const routeQuery = (q, page) => ({
  ...(q.all ? { all: '1' } : { folder: q.folder }), q: q.q, where: q.where, page: page > 1 ? page : undefined
})

// Runs a search and stores the page. A newer search cancels an older one.
// Resolves to the page, or null when it failed or was replaced.
export async function runSearch(api, query, { page = 1, size = 50 } = {}, store = searchStore) {
  controllers.get(store)?.abort()
  const ctl = new AbortController()
  controllers.set(store, ctl)
  if (!sameQuery(store.query, query)) store.result = null
  Object.assign(store, { query: { ...query }, page, size, loading: true, error: null })
  try {
    const { folder, all, q, where } = query
    const result = all
      ? await api.search.all({ q, where, page, size }, { signal: ctl.signal })
      : await api.search.search({ folder, q, where, page, size }, { signal: ctl.signal })
    if (ctl.signal.aborted) return null
    store.result = result
    return result
  } catch (err) {
    if (ctl.signal.aborted || err?.name === 'AbortError') return null
    store.error = err
    return null
  } finally {
    if (controllers.get(store) === ctl) {
      store.loading = false
      controllers.delete(store)
    }
  }
}

export function clearSearch(store = searchStore) {
  controllers.get(store)?.abort()
  controllers.delete(store)
  Object.assign(store, { query: null, page: 1, result: null, loading: false, error: null })
}

export function pageCount(store = searchStore) {
  const r = store.result
  return r ? Math.max(1, Math.ceil(r.total / r.size)) : 0
}
