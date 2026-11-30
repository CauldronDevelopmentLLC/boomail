// Safe senders through a SieveStore and a MailStore (shared/safe-senders.js
// has the script format). Takes the adapters as arguments, so it runs in
// tests without Nitro. Every change for one user goes through queue(), so a
// save from the Filters page and a send at the same time cannot lose each
// other's change (each reads the script, changes it and writes it back).

import { BoomailError } from '#shared/errors.js'
import { underRole } from '#layers/core/lib/folder-order.js'
import {
  SAFE_SCRIPT, MAX_ENTRIES, MAX_CONTACTS, emptySafe, readSafe, generateSafe, normalizeEntry, addContacts
} from '#shared/safe-senders.js'
import { MAX_SCRIPT } from './generate.js'

// A Sent folder's first scan reads at most this many of its newest messages.
export const SCAN_LIMIT = 20000
const CHUNK = 500

const queues = new Map()

// Runs fn() after every earlier job for user has finished.
export function queue(user, fn) {
  const prev = queues.get(user) || Promise.resolve()
  const run = prev.catch(() => {}).then(fn)
  const tail = run.catch(() => {})
  queues.set(user, tail)
  tail.then(() => { if (queues.get(user) === tail) queues.delete(user) })
  return run
}

// -> { v, entries, contacts, scanned }; empty when there is no script yet.
export async function loadSafe(sieve) {
  const scripts = await sieve.listScripts()
  if (!scripts.some(s => s.name === SAFE_SCRIPT)) return emptySafe()
  return readSafe(await sieve.getScript(SAFE_SCRIPT)) || emptySafe()
}

// Writes the script. It is never made active: the global spam rule
// includes it.
export async function storeSafe(sieve, doc) {
  const script = generateSafe(doc)
  if (new TextEncoder().encode(script).length > MAX_SCRIPT) {
    throw new BoomailError('TOO_LARGE', 'The safe senders list is over 1 MB.')
  }
  await sieve.putScript(SAFE_SCRIPT, script)
  return doc
}

// entries from the Filters page. Throws BAD_REQUEST with field
// "entries[n]" for the first entry that is not an address or domain.
export function cleanEntries(list) {
  const out = []
  list.forEach((text, i) => {
    const e = normalizeEntry(text)
    if (!e) throw new BoomailError('BAD_REQUEST', 'Enter an email address or a domain such as example.com.', { field: `entries[${i}]` })
    if (!out.includes(e)) out.push(e)
  })
  if (out.length > MAX_ENTRIES) throw new BoomailError('BAD_REQUEST', `At most ${MAX_ENTRIES} entries.`, { field: 'entries' })
  return out
}

// Saves the page's lists. contacts may only shrink: the page removes people,
// boomail adds them.
export async function saveSafe(sieve, user, { entries, contacts }) {
  const clean = cleanEntries(entries)
  return queue(user, async () => {
    const doc = await loadSafe(sieve)
    const keep = new Set(contacts.map(normalizeEntry).filter(Boolean))
    const next = { ...doc, entries: clean, contacts: doc.contacts.filter(c => keep.has(c)) }
    await storeSafe(sieve, next)
    return { entries: next.entries, contacts: next.contacts }
  })
}

// After a send: adds the recipients. own(address) is true for the user's
// own addresses. Resolves to how many were added.
export function rememberSent(sieve, user, addresses, own) {
  return queue(user, async () => {
    const doc = await loadSafe(sieve)
    const { doc: next, added } = addContacts(doc, addresses, own)
    if (added) await storeSafe(sieve, next)
    return added
  })
}

// Reads the recipients of mail in Sent and its subfolders that came in
// since the last scan (all of it the first time, newest SCAN_LIMIT per
// folder), and adds them. A folder whose UIDVALIDITY changed is read again.
// Resolves to { added, folders }.
export function scanSent(store, sieve, user, own) {
  return queue(user, async () => {
    const tree = await store.listFolders({})
    const sent = tree.folders.filter(f => !f.noSelect && underRole(tree.folders, f.path, 'sent')).map(f => f.path)
    let doc = await loadSafe(sieve)
    const scanned = { ...doc.scanned }
    let added = 0
    for (const folder of sent) {
      // Every message has an @ in From, To or Cc.
      const r = await store.search(folder, { q: '@', where: 'people' })
      const last = scanned[folder]
      const since = last && last.uidValidity === r.uidValidity ? last.uid : 0
      const uids = r.uids.filter(u => u > since).slice(0, SCAN_LIMIT)
      const newest = r.uids.reduce((m, u) => (u > m ? u : m), since)
      for (let i = 0; i < uids.length; i += CHUNK) {
        const rows = await store.summaries(folder, uids.slice(i, i + CHUNK))
        const to = rows.messages.flatMap(m => [...m.to, ...m.cc].map(a => a.address))
        const step = addContacts(doc, to, own)
        doc = step.doc
        added += step.added
      }
      scanned[folder] = { uidValidity: r.uidValidity, uid: newest }
    }
    const changed = added > 0 || JSON.stringify(scanned) !== JSON.stringify(doc.scanned)
    if (changed) await storeSafe(sieve, { ...doc, scanned, contacts: doc.contacts.slice(-MAX_CONTACTS) })
    return { added, folders: sent.length }
  })
}
