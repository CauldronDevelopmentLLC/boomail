// All mail with one address or domain (GET /api/search/with): every folder
// the all-folders search covers, From, To or Cc, merged newest first.
//
// who: "ann@example.com" (that address) or "@example.com" / "example.com"
// (exactly that domain). IMAP SEARCH matches substrings, so each hit is
// checked against its envelope: "@example.com" must not match
// "@example.com.evil". incoming: false when the user sent it (From is the
// login or one of their From addresses, wildcards included), true otherwise.
// The rows are kept a minute per session and who, so paging is a slice.

import { BoomailError } from '#shared/errors.js'
import { searchTargets } from './search-all.js'
import { ownAddresses } from '#shared/prefs/identities.js'

export const CACHE_MS = 60 * 1000
// Newest rows kept per folder and in all; a bigger match is cut (limited).
export const LIMIT = 5000
const CHUNK = 500
const MAX_ENTRIES = 50

// "Ann <ANN@Example.com>" -> { kind: 'address', value: 'ann@example.com' };
// "@example.com" or "example.com" -> { kind: 'domain', value: 'example.com' }.
export function parseWho(text) {
  let v = String(text || '').trim().toLowerCase()
  const angle = /<([^>]+)>/.exec(v)
  if (angle) v = angle[1].trim()
  v = v.replace(/^mailto:/, '')
  const at = v.lastIndexOf('@')
  const local = at > 0 ? v.slice(0, at) : ''
  const domain = at >= 0 ? v.slice(at + 1) : v
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain) && !/^\[[0-9a-f:.]+\]$/.test(domain)) {
    throw new BoomailError('BAD_REQUEST', 'Enter an email address or a domain such as example.com.', { field: 'who' })
  }
  if (local) {
    if (/[\s<>()@,;:"]/.test(local)) throw new BoomailError('BAD_REQUEST', 'Enter an email address or a domain such as example.com.', { field: 'who' })
    return { kind: 'address', value: `${local}@${domain}` }
  }
  return { kind: 'domain', value: domain }
}

const lower = a => String(a?.address || '').toLowerCase()

export function matcher(who) {
  if (who.kind === 'address') return a => lower(a) === who.value
  return a => { const s = lower(a); return s.slice(s.lastIndexOf('@') + 1) === who.value }
}

// mine: shared/prefs/identities.js ownAddresses (re-exported for callers).
export { ownAddresses }

export function createCorrespondence({ now = () => Date.now() } = {}) {
  const cache = new Map()

  async function collect(store, who, mine) {
    const is = matcher(who)
    const q = who.kind === 'address' ? who.value : `@${who.value}`
    const paths = await searchTargets(store)
    const rows = []
    const failed = []
    let limited = false
    for (const folder of paths) {
      try {
        let { uids } = await store.search(folder, { q, where: 'people' })
        if (uids.length > LIMIT) { uids = uids.slice(0, LIMIT); limited = true }
        for (let i = 0; i < uids.length; i += CHUNK) {
          const r = await store.summaries(folder, uids.slice(i, i + CHUNK))
          for (const m of r.messages) {
            if (m.from.some(is) || m.to.some(is) || m.cc.some(is)) rows.push({ ...m, folder, incoming: !m.from.some(mine) })
          }
        }
      } catch {
        failed.push(folder)
      }
    }
    rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    if (rows.length > LIMIT) { rows.length = LIMIT; limited = true }
    return { at: now(), rows, failed, folders: paths.length, limited }
  }

  // mine: ownAddresses(...); by default nothing is the user's.
  async function run(store, sessionId, { who: text, page, size, fresh = false }, mine = () => false) {
    const who = parseWho(text)
    const key = JSON.stringify([sessionId, who.kind, who.value])
    let entry = cache.get(key)
    if (!entry || fresh || now() - entry.at >= CACHE_MS) {
      entry = await collect(store, who, mine)
      cache.set(key, entry)
      while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value)
    }
    const start = (page - 1) * size
    return {
      who: who.kind === 'address' ? who.value : `@${who.value}`,
      total: entry.rows.length,
      page,
      size,
      folders: entry.folders,
      failed: entry.failed,
      limited: entry.limited,
      messages: entry.rows.slice(start, start + size)
    }
  }

  return { run, forget: () => cache.clear() }
}

export const correspondence = createCorrespondence()
