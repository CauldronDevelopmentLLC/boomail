// Compose's part of the page context (shared/page-context.js) and the edits
// the AI pane asks for through it.
//
//   toPageDraft(state)                 -> draftFields for $pageContext.set
//   insertAt(body, text, { at, cursor, sigStart })
//                                      -> { body, at, end } at 'cursor': text
//                                         put at the cursor, else before the
//                                         signature; at 'top': first in the
//                                         body, then one blank line
//   identityFor(identities, address)   -> { index, address } or null

import { findIdentity, isWildcardEmail } from './reply-from.js'

// Wait this long after the last change before publishing the draft again.
export const PUBLISH_MS = 300

// The draftFields maxima (shared/page-context.js).
const MAX = { from: 1000, to: 20000, cc: 20000, bcc: 20000, subject: 2000, body: 200000, inReplyTo: 2000 }
const cut = (v, n) => String(v ?? '').slice(0, n)

// state: the compose page state (mode, message).
export function toPageDraft(state) {
  const m = state.message
  // A reopened draft's source is the draft itself, not the message it answers.
  const src = m.source && m.source.mode !== 'draft' ? { folder: m.source.folder, uid: m.source.uid } : null
  return {
    mode: state.mode || 'new',
    from: cut(m.from, MAX.from),
    to: cut(m.to, MAX.to),
    cc: cut(m.cc, MAX.cc),
    bcc: cut(m.bcc, MAX.bcc),
    subject: cut(m.subject, MAX.subject),
    body: cut(m.body, MAX.body),
    inReplyTo: m.inReplyTo ? cut(m.inReplyTo, MAX.inReplyTo) : null,
    source: src
  }
}

const clamp = (n, max) => Math.min(Math.max(0, Number.isInteger(n) ? n : max), max)

// cursor: { start, end } or null. With a selection the text goes after it,
// so no user text is lost. Without a cursor it goes at sigStart (the
// signature spot), or at the end.
export function insertAt(body, text, { at: where = 'cursor', cursor = null, sigStart = null } = {}) {
  const add = String(text ?? '').replace(/\r\n?/g, '\n')
  if (where === 'top') return insertTop(body, add, sigStart)
  let at
  if (cursor) {
    at = clamp(cursor.end ?? cursor.start, body.length)
  } else {
    at = clamp(sigStart ?? body.length, body.length)
  }
  let piece = add
  // Appended text starts on a line of its own.
  if (!cursor && at > 0 && body[at - 1] !== '\n' && piece && !piece.startsWith('\n')) piece = '\n' + piece
  return { body: body.slice(0, at) + piece + body.slice(at), at, end: at + piece.length }
}

// The text first, then exactly one blank line before the rest of the body.
// Extra leading newlines of the body go, but never ones inside the
// signature (it starts at sigStart), so a From change can still swap it.
function insertTop(body, add, sigStart) {
  const text = add.replace(/\s+$/, '')
  // An empty body (white space only holds no signature): just the text.
  if (!body.trim()) return { body: text, at: 0, end: text.length }
  const lead = body.match(/^\n*/)[0].length
  const limit = Number.isInteger(sigStart) ? Math.max(0, Math.min(sigStart, lead)) : lead
  const drop = Math.max(0, Math.min(lead - 2, limit))
  const left = lead - drop
  const sep = text ? '\n'.repeat(Math.max(0, 2 - left)) : ''
  return { body: text + sep + body.slice(drop), at: 0, end: text.length }
}

// The From entry for an address. A fixed entry gives its own address; a
// wildcard entry gives the address as typed. null when no entry owns it.
export function identityFor(identities, address) {
  const a = String(address ?? '').trim()
  if (!a) return null
  const index = findIdentity(identities, a)
  if (index < 0) return null
  const id = identities[index]
  return { index, address: isWildcardEmail(id.email) ? a : id.email }
}
