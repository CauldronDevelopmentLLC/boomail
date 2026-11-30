// Shared code for the mail tools (B2). Tools use only ctx.mailStore's read
// methods (READ_METHODS in shared/ai-tools.js).

import { parseRef, formatRef } from '#shared/ai-tools.js'
import { FLAG_NAMES } from '#shared/adapters.js'
import { BoomailError } from '#shared/errors.js'
import { expand, ownAddresses } from '#shared/prefs/identities.js'

const CHUNK = 500
export const DAY_MS = 24 * 60 * 60 * 1000

// args.ref -> { folder, uidValidity, uid }, or BAD_REQUEST.
export function refOrThrow(text, field = 'ref') {
  const r = parseRef(text)
  if (!r) throw new BoomailError('BAD_REQUEST', 'Not a message ref. Use a ref from a list, search or thread result.', { field })
  return r
}

export function goneError(ref) {
  return new BoomailError('NOT_FOUND', `Message ${ref} is no longer there. List or search the folder again.`)
}

// fetchMessage for a ref; NOT_FOUND when the uid is gone or the folder's
// uidValidity changed.
export async function fetchByRef(store, text) {
  const r = refOrThrow(text)
  let fetched
  try {
    fetched = await store.fetchMessage(r.folder, r.uid)
  } catch (e) {
    if (e?.code === 'NOT_FOUND') throw goneError(text)
    throw e
  }
  if (fetched.uidValidity !== r.uidValidity) throw goneError(text)
  return { ...r, fetched }
}

const flagList = flags => FLAG_NAMES.filter(f => (Array.isArray(flags) ? flags.includes(f) : flags?.[f]))

function formatAddress(a) {
  if (!a) return ''
  const name = String(a.name || '').replace(/[\r\n]+/g, ' ').trim()
  const addr = String(a.address || '').trim()
  return name && addr ? `${name} <${addr}>` : name || addr
}

function addressText(list, max) {
  const shown = (list || []).slice(0, max).map(formatAddress).filter(Boolean)
  const more = (list || []).length - Math.min(max, (list || []).length)
  return (shown.join(', ') + (more > 0 ? ` (+${more} more)` : '')).slice(0, 1000)
}

// A MailStore summary -> a tool row (shared/ai-tools.js row).
export function mailRow(folder, uidValidity, m) {
  return {
    ref: formatRef({ folder, uidValidity, uid: m.uid }),
    date: m.date,
    from: addressText(m.from, 2),
    to: addressText(m.to, 3),
    subject: String(m.subject || '').slice(0, 2000),
    flags: flagList(m.flags),
    size: m.size,
    hasAttachments: !!m.attachment
  }
}

// summaries() in chunks. { uidValidity, messages } in uid order.
export async function summariesOf(store, folder, uids) {
  let uidValidity = null
  const messages = []
  for (let i = 0; i < uids.length; i += CHUNK) {
    const r = await store.summaries(folder, uids.slice(i, i + CHUNK))
    uidValidity ??= r.uidValidity
    messages.push(...r.messages)
  }
  return { uidValidity, messages }
}

// fetchHeaders() in chunks. { uidValidity, headers: [{ uid, raw }] }.
export async function headersOf(store, folder, uids) {
  let uidValidity = null
  const headers = []
  for (let i = 0; i < uids.length; i += CHUNK) {
    const r = await store.fetchHeaders(folder, uids.slice(i, i + CHUNK))
    uidValidity ??= r.uidValidity
    headers.push(...r.headers)
  }
  return { uidValidity, headers }
}

// At most n uids, the newest: the store gives them newest first by date,
// but a bigger uid is also a later arrival, so the n biggest are kept
// whatever the order. The order of the kept uids is the store's.
export function newestUids(uids, n) {
  if (uids.length <= n) return uids
  const min = [...uids].sort((a, b) => b - a)[n - 1]
  return uids.filter(u => u >= min)
}

// The user's identities as expand() gives them; [] when prefs fail.
export function identitiesOf(ctx) {
  try {
    return expand(ctx.prefs('identities'))
  } catch {
    return []
  }
}

// mine(address): the login and every From address, wildcards included.
export function mineOf(ctx) {
  return ownAddresses(String(ctx.session?.user || '').toLowerCase(), identitiesOf(ctx).map(i => i.email))
}

// listFolders once: { folders (selectable paths, tree order), sent, inbox }.
export async function folderMap(store) {
  const tree = await store.listFolders({})
  const selectable = tree.folders.filter(f => !f.noSelect)
  const byRole = role => selectable.filter(f => f.role === role).map(f => f.path)
  let sent = byRole('sent')
  if (!sent.length) sent = selectable.filter(f => /(^|[./])sent$/i.test(f.path)).map(f => f.path)
  const inbox = byRole('inbox')[0] || selectable.find(f => f.path.toUpperCase() === 'INBOX')?.path || 'INBOX'
  return { tree, folders: selectable.map(f => f.path), sent, inbox }
}

// Message-IDs in a header value, lowercased: "<a@b> <c@d>" -> ['<a@b>', '<c@d>'].
export function messageIdsIn(value) {
  return (String(value || '').match(/<[^<>\s]+>/g) || []).map(x => x.toLowerCase())
}

// YYYY-MM-DD of a time in UTC.
export const isoDayOf = t => new Date(t).toISOString().slice(0, 10)

// Whole days between an ISO date and now.
export const ageDaysOf = (date, now = Date.now()) => Math.max(0, Math.floor((now - new Date(date).getTime()) / DAY_MS))

// Newest first by date, then by uid.
export const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)
