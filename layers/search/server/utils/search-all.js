// Search every subscribed folder that holds mail (GET /api/search/all).
// One IMAP SEARCH per folder, one after another on the user's connection.
// The matches are kept for a minute per session and query, so turning a
// page does not search every folder again.

import { orderFolders } from '#layers/core/lib/folder-order.js'

export const CACHE_MS = 60 * 1000
const MAX_ENTRIES = 200

// The folders to search: subscribed (and INBOX), in tree order, that can
// hold mail.
export async function searchTargets(store) {
  const tree = await store.listFolders({})
  return orderFolders(tree.folders, { subscribedOnly: true, delimiter: tree.delimiter })
    .filter(f => !f.noSelect && f.selectable !== false)
    .map(f => f.path)
}

export function createSearchAll({ now = () => Date.now() } = {}) {
  const cache = new Map() // key -> { at, hits: [{ folder, uids }], failed, folders }
  const targets = searchTargets

  async function matches(store, key, { q, where, filter = '' }, fresh = false) {
    const hit = cache.get(key)
    if (hit && !fresh && now() - hit.at < CACHE_MS) return hit
    const paths = await targets(store)
    const hits = []
    const failed = []
    for (const folder of paths) {
      try {
        const r = await store.search(folder, { q, where, filter })
        if (r.uids.length) hits.push({ folder, uids: r.uids })
      } catch {
        failed.push(folder)
      }
    }
    const entry = { at: now(), hits, failed, folders: paths.length }
    cache.set(key, entry)
    while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value)
    return entry
  }

  // One page of rows across the folders, grouped by folder.
  async function run(store, sessionId, { q, where, filter = '', fresh = false, page, size }) {
    const found = await matches(store, JSON.stringify([sessionId, q, where, filter]), { q, where, filter }, fresh)
    const total = found.hits.reduce((n, h) => n + h.uids.length, 0)
    let skip = (page - 1) * size
    let want = size
    const messages = []
    for (const { folder, uids } of found.hits) {
      if (want <= 0) break
      if (skip >= uids.length) { skip -= uids.length; continue }
      const slice = uids.slice(skip, skip + want)
      skip = 0
      want -= slice.length
      try {
        const rows = await store.summaries(folder, slice)
        for (const m of rows.messages) messages.push({ ...m, folder })
      } catch {
        // The folder went away since the search: its rows are left out.
      }
    }
    return { total, page, size, folders: found.folders, failed: found.failed, messages }
  }

  return { run, forget: () => cache.clear(), get size() { return cache.size } }
}

export const searchAll = createSearchAll()
