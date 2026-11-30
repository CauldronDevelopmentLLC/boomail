// Shared code for the draft and send routes.
//
// MIME: core's own builder (layers/core/server/protocols/mime.js) writes the
// message. Bcc is written only for drafts (keepBcc), never for send.

import { isEmail } from '#shared/schema.js'
import { BoomailError, isBoomailError } from '#shared/errors.js'
import { buildMessage } from '#layers/core/server/protocols/mime.js'
import { MAX_BYTES, messageSize, formatSize } from '../../stores/drafts-size.js'

export { MAX_BYTES }

const FALLBACK = { drafts: 'INBOX.Drafts', sent: 'INBOX.Sent', trash: 'INBOX.Trash' }

// Split "Ann <ann@x.org>, "Doe, Bo" <bo@y.org>" on commas outside quotes and
// angle brackets.
function splitList(text) {
  const out = []
  let cur = '', quote = false, angle = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\\' && quote) { cur += c + (text[++i] ?? ''); continue }
    if (c === '"') quote = !quote
    else if (!quote && c === '<') angle = true
    else if (!quote && c === '>') angle = false
    if (c === ',' && !quote && !angle) { out.push(cur); cur = '' } else cur += c
  }
  out.push(cur)
  return out.map(x => x.trim()).filter(Boolean)
}

// Parse what the user typed in To, Cc or Bcc. Throws BAD_REQUEST with the
// field name when an entry is not an address.
export function parseAddresses(text, field) {
  return splitList(text || '').map(item => {
    const m = /^(.*?)<([^<>]*)>$/.exec(item)
    let name = '', address = item
    if (m) {
      name = m[1].trim().replace(/^"(.*)"$/s, '$1').replace(/\\(.)/g, '$1').trim()
      address = m[2].trim()
    }
    if (!isEmail(address)) {
      throw new BoomailError('BAD_REQUEST', `"${item}" is not an email address.`, { field })
    }
    return { name, address }
  })
}

// The identity that owns an address: an exact entry, or a wildcard entry
// such as *@jo.example.com. null when none matches.
export function findIdentity(identities, address) {
  const a = address.toLowerCase()
  const exact = identities.find(i => i.email.toLowerCase() === a)
  if (exact) return exact
  const domain = a.slice(a.lastIndexOf('@') + 1)
  return identities.find(i => i.email.toLowerCase() === `*@${domain}`) || null
}

// From must be one of the user's own addresses. With no identities saved,
// only the login address is allowed. The mail server checks again.
// identities: expand() of the identities prefs section. The login address
// gets no display name when the user has no addresses yet.
export function checkFrom(identities, from, user, name = '') {
  const identity = findIdentity(identities, from)
  if (identity) return identity
  if (!identities.length && from.toLowerCase() === user.toLowerCase()) return { name, email: from, replyTo: '' }
  throw new BoomailError('BAD_REQUEST', `${from} is not one of your addresses.`, { field: 'from' })
}

export async function specialFolders(store) {
  const out = { ...FALLBACK }
  try {
    const tree = await store.listFolders({})
    for (const role of ['drafts', 'sent', 'trash']) {
      const f = tree.folders.find(x => x.role === role)
      if (f) out[role] = f.path
    }
  } catch {
    // Use the defaults.
  }
  return out
}

// The upload bytes for a list of upload ids. Drafts skip uploads that are
// gone; send fails with NOT_FOUND.
export function loadAttachments(uploads, ids, { skipMissing = false } = {}) {
  const out = []
  for (const id of ids) {
    try {
      const u = uploads.get(id)
      out.push({ name: u.name, type: u.type || 'application/octet-stream', data: u.data, size: u.size })
    } catch (err) {
      if (skipMissing && isBoomailError(err) && err.code === 'NOT_FOUND') continue
      if (isBoomailError(err) && err.code === 'NOT_FOUND') {
        throw new BoomailError('NOT_FOUND', 'An attachment is gone. Remove it and add it again.', { field: 'attachments' })
      }
      throw err
    }
  }
  return out
}

export function checkSize(message, attachments) {
  const size = messageSize(message.body, attachments.map(a => a.size))
  if (size > MAX_BYTES) {
    throw new BoomailError('TOO_LARGE', `The message is ${formatSize(size)} after encoding. The limit is ${formatSize(MAX_BYTES)}.`, { field: 'attachments' })
  }
  return size
}

// Build the raw message with core's MIME builder. Returns { raw, messageId }.
export async function build(message, { identity, attachments, draft = false, draftId }) {
  const parse = (text, field) => draft ? safeParse(text) : parseAddresses(text, field)
  const from = { name: identity?.name || '', address: message.from }
  const r = await buildMessage({
    from,
    to: parse(message.to, 'to'),
    cc: parse(message.cc, 'cc'),
    bcc: parse(message.bcc, 'bcc'),
    keepBcc: draft,
    replyTo: identity?.replyTo ? [{ name: identity.name || '', address: identity.replyTo }] : undefined,
    subject: message.subject,
    text: message.body,
    attachments: attachments.map(a => ({ filename: a.name, contentType: a.type, data: a.data })),
    priority: message.priority,
    receiptTo: message.requestMdn ? message.from : undefined,
    inReplyTo: message.inReplyTo || undefined,
    references: message.references.length ? message.references : undefined,
    date: new Date(),
    headers: draft && draftId ? { 'X-Boomail-Draft': draftId } : undefined
  })
  return { raw: r.raw, messageId: r.messageId }
}

// A draft may hold half-typed addresses. Keep the ones that parse.
function safeParse(text) {
  return splitList(text || '').flatMap(item => {
    try {
      return parseAddresses(item, 'to')
    } catch {
      return []
    }
  })
}

// ---------------------------------------------------------------------------
// The saved copies of each draft, by session and draft id. Each save appends
// a new copy and deletes the older ones. A copy that could not be deleted
// stays on the list, so the next save, send or discard tries again.

const copies = new Map()
const key = (session, draftId) => `${session.id}:${draftId}`
const same = (a, b) => a.folder === b.folder && a.uid === b.uid

// Every copy saved for this draft that is still known, oldest first.
export function getCopies(session, draftId) {
  return [...(copies.get(key(session, draftId)) || [])]
}

export function setCopies(session, draftId, list) {
  if (list && list.length) copies.set(key(session, draftId), [...list])
  else copies.delete(key(session, draftId))
}

export function addCopy(session, draftId, copy) {
  setCopies(session, draftId, [...getCopies(session, draftId), copy])
}

export function clearCopies() {
  copies.clear()
}

// Delete a message for good (\Deleted, then UID EXPUNGE; not Trash).
// Returns false instead of throwing: a stale copy is better than a failed
// save or send. A message that is already gone counts as deleted.
export async function purge(store, folder, uid) {
  try {
    await store.expungeMessages(folder, [uid])
    return true
  } catch (err) {
    return isBoomailError(err) && err.code === 'NOT_FOUND'
  }
}

// The draft the user reopened from Drafts (message.source with mode
// "draft", or the folder and uid given to discard). Only a message in the
// Drafts folder, or one with the \Draft flag, counts, so this never deletes
// other mail.
export async function draftSource(store, folders, src) {
  if (!src || !src.folder || !src.uid) return null
  if (src.mode && src.mode !== 'draft') return null
  const ref = { folder: src.folder, uid: Number(src.uid) }
  if (ref.folder === folders.drafts) return ref
  try {
    const m = await store.fetchMessage(ref.folder, ref.uid)
    return m.flags.includes('draft') ? ref : null
  } catch {
    return null
  }
}

// Delete every earlier copy of a draft except keep (the copy just saved),
// and the reopened draft. Copies that could not be deleted stay listed.
export async function purgeCopies(store, folders, session, draftId, source, keep = null) {
  const targets = getCopies(session, draftId).filter(c => !keep || !same(c, keep))
  const src = await draftSource(store, folders, source)
  if (src && !targets.some(t => same(t, src)) && !(keep && same(keep, src))) targets.push(src)
  const left = []
  for (const t of targets) if (!(await purge(store, t.folder, t.uid))) left.push(t)
  setCopies(session, draftId, keep ? [...left, keep] : left)
  return targets.length - left.length
}

// Discard: delete every saved copy of the draft for good, and the draft the
// user reopened from Drafts. Returns how many it removed.
export function discardDraft(store, folders, session, draftId, source = null) {
  return purgeCopies(store, folders, session, draftId, source && { ...source, mode: 'draft' })
}

// Send and draft saves need a whole From address (draft.from is '' while the
// user has not typed the name part of a wildcard entry).
export function requireFrom(from) {
  if (!from) throw new BoomailError('BAD_REQUEST', 'Pick a From address. On a wildcard entry, type the name before the @.', { field: 'from' })
}
