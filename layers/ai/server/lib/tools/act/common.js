// Helpers shared by the act tools (B3): proposal ids, refs, header parsing,
// address formatting and the user's own addresses.

import { randomBytes } from 'node:crypto'
import PostalMime from 'postal-mime'
import { BoomailError } from '#shared/errors.js'
import { parseRef } from '#shared/ai-tools.js'
import { expand, ownAddresses } from '#shared/prefs/identities.js'

// A proposal id, unique in the chat: "p_" and 12 url-safe characters.
export const actProposalId = () => `p_${randomBytes(9).toString('base64url')}`

export const ACT_PROPOSAL_NOTE = 'Shown to the user. Nothing happens until they accept.'

// parseRef() or BAD_REQUEST on field.
export function actRef(text, field = 'ref') {
  const r = parseRef(text)
  if (!r) throw new BoomailError('BAD_REQUEST', 'Not a message ref. Use a ref from a list, search or thread result.', { field })
  return r
}

export const actStaleRef = (ref, field = 'ref') =>
  new BoomailError('NOT_FOUND', `Message ${ref} is gone or the folder changed. List or search again for a fresh ref.`, { field })

// The raw header block of one message, parsed with postal-mime. Throws
// NOT_FOUND when the message is gone or the folder's uidValidity changed.
export async function actReadHeaders(mailStore, ref, field = 'ref') {
  const r = actRef(ref, field)
  let res
  try {
    res = await mailStore.fetchHeaders(r.folder, [r.uid])
  } catch (e) {
    if (e?.code === 'NOT_FOUND') throw actStaleRef(ref, field)
    throw e
  }
  const hit = res.uidValidity === r.uidValidity && res.headers.find(h => h.uid === r.uid)
  if (!hit) throw actStaleRef(ref, field)
  let end = hit.raw.length
  while (end > 0 && (hit.raw[end - 1] === '\n' || hit.raw[end - 1] === '\r')) end--
  const raw = hit.raw.slice(0, end) + '\r\n\r\n'
  const parsed = await PostalMime.parse(raw)
  const header = name => parsed.headers.find(h => h.key === name)?.value ?? null
  return {
    ...r,
    from: parsed.from || null,
    replyTo: parsed.replyTo || [],
    to: parsed.to || [],
    cc: parsed.cc || [],
    subject: parsed.subject || '',
    messageId: clean(parsed.messageId),
    inReplyTo: clean(parsed.inReplyTo),
    references: actMessageIds(parsed.references),
    deliveredTo: header('delivered-to')
  }
}

const clean = v => (typeof v === 'string' && v.trim() ? v.trim() : null)

// "<a@x> <b@x>" -> ['<a@x>', '<b@x>']
export function actMessageIds(value) {
  if (typeof value !== 'string') return []
  const ids = value.match(/<[^<>\s]+>/g)
  return ids || value.split(/\s+/).filter(Boolean)
}

// Flattens postal-mime groups into plain { name, address } entries.
export function actFlatAddresses(list) {
  const out = []
  for (const a of Array.isArray(list) ? list : (list ? [list] : [])) {
    if (Array.isArray(a?.group)) out.push(...actFlatAddresses(a.group))
    else if (a?.address) out.push({ name: a.name || '', address: a.address })
  }
  return out
}

// { name, address } -> 'Name <a@b>' or 'a@b'.
export function actAddress(a) {
  if (!a?.address) return ''
  const name = String(a.name || '').replace(/[\r\n]+/g, ' ').trim()
  if (!name) return a.address
  const quoted = /[()<>[\]:;@\\,."]/.test(name) ? `"${name.replace(/(["\\])/g, '\\$1')}"` : name
  return `${quoted} <${a.address}>`
}

// The address part of "Name <a@b>" or "a@b", lowercase; '' when none.
export function actBareAddress(text) {
  const t = String(text ?? '').trim()
  const m = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(t) || /^([^\s<>"]+@[^\s<>"]+)$/.exec(t)
  return m ? m[1].toLowerCase() : ''
}

// The user's identities: { emails (exact, lowercase), isOwn(address) }.
export function actUserAddresses(ctx) {
  let emails
  try { emails = expand(ctx.prefs('identities')).map(i => i.email.toLowerCase()) } catch { emails = [] }
  const user = String(ctx.session?.user || '').toLowerCase()
  return { emails, user, isOwn: ownAddresses(user, emails) }
}

// Cuts a string to max characters.
export const actCut = (text, max) => {
  const t = String(text ?? '')
  return t.length > max ? t.slice(0, max) : t
}
