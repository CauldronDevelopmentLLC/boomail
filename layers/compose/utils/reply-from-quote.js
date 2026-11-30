// Builds the prefilled message for compose.init: subject prefix, recipients,
// From by the reply rules, the citation line, the quote or forwarded text and
// the signature. Pure functions, so the server route and the tests share them.

import { matchReplyFrom, replyCandidates, defaultIdentityIndex, isOwnAddress, isWildcardEmail } from './reply-from.js'
import { signatureChunk, layoutBody } from './signature.js'
import { citationDate } from '#layers/core/lib/dates.js'
import en from '../messages.js'
import de from '../messages.de.js'
import it from '../messages.it.js'
import ka from '../messages.ka.js'
import fi from '../messages.fi.js'
import zh from '../messages.zh.js'

// "Ann Example <ann@example.com>"; quotes the name when it needs it.
export function composeFormatAddress({ name = '', address = '' } = {}) {
  if (!name || name === address) return address
  const n = /[",:;<>@()[\]\\.]/.test(name) ? `"${name.replace(/(["\\])/g, '\\$1')}"` : name
  return `${n} <${address}>`
}

export const composeFormatList = list => (list || []).map(composeFormatAddress).join(', ')

export function replySubject(subject) {
  const s = String(subject || '').trim()
  return /^(re|aw|sv|antw)\s*:/i.test(s) ? s : `Re: ${s}`
}

export function forwardSubject(subject) {
  const s = String(subject || '').trim()
  return /^(fwd?|wg)\s*:/i.test(s) ? s : `Fwd: ${s}`
}

// The quote line and forward header are written in the user's language
// (display.language), as SquirrelMail did: compose.quote.* and
// compose.forward.* from the messages files.
const TEXT = { en, de, it, ka, fi, zh }

export function quoteText(lang, key, params = {}) {
  const text = TEXT[lang]?.[key] || en[key] || key
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m))
}

// "Sun, Nov 15 2026 10:42" in the user's time zone (core's citationDate).
export { citationDate }

const authorName = (m, lang) => {
  const a = m.from?.[0]
  return a ? (a.name || a.address) : quoteText(lang, 'quote.someone')
}

export const quoteLines = text => String(text || '').replace(/\r\n/g, '\n').replace(/\n+$/, '')
  .split('\n').map(l => (l.startsWith('>') ? `>${l}` : `> ${l}`)).join('\n')

// The quoted reply text with its citation line (SquirrelMail reply_citation_style).
// lang: the user's display.language.
export function replyQuote(m, { citationStyle = 'date_time_author', timeZone = 'UTC', lang = 'en' } = {}) {
  const q = quoteLines(m.text)
  const name = authorName(m, lang)
  switch (citationStyle) {
    case 'none': return q
    case 'author_said': return `${quoteText(lang, 'quote.said', { name })}\n${q}`
    case 'quote_who': return `<quote who="${name}">\n${q}\n</quote>`
    default: {
      const date = citationDate(m.date, timeZone, lang)
      return `${date ? quoteText(lang, 'quote.onWrote', { date, name }) : quoteText(lang, 'quote.wrote', { name })}\n${q}`
    }
  }
}

// The forwarded text: a header block and the body, not quoted.
export function forwardText(m, { timeZone = 'UTC', lang = 'en' } = {}) {
  const line = (key, value) => quoteText(lang, `forward.${key}`, { value })
  const lines = [quoteText(lang, 'forward.header'), line('subject', m.subject || ''), line('from', composeFormatList(m.from))]
  if (m.date) lines.push(line('date', citationDate(m.date, timeZone, lang)))
  if (m.to?.length) lines.push(line('to', composeFormatList(m.to)))
  if (m.cc?.length) lines.push(line('cc', composeFormatList(m.cc)))
  return lines.join('\n') + '\n\n' + String(m.text || '').replace(/\r\n/g, '\n').replace(/\n+$/, '')
}

// To and Cc for a reply.
//   reply: Reply-To, else From.
//   reply-all: also every To and Cc. The user's own addresses are dropped
//   unless includeSelf (includeSelfReplyAll) is on. No address twice.
export function replyRecipients(m, mode, { identities = [], user = '', includeSelf = false, from = '' } = {}) {
  const primary = m.replyTo?.length ? m.replyTo : m.from || []
  if (mode !== 'reply-all') return { to: composeFormatList(primary), cc: '' }
  const seen = new Set()
  const keep = a => {
    const k = String(a.address || '').toLowerCase()
    if (!k || seen.has(k)) return false
    seen.add(k)
    if (!includeSelf && (isOwnAddress(identities, a.address, user) || k === String(from).toLowerCase())) return false
    return true
  }
  const to = [...primary, ...(m.to || [])].filter(keep)
  const cc = (m.cc || []).filter(keep)
  // Never leave To empty when there is a Cc.
  if (!to.length && cc.length) to.push(cc.shift())
  return { to: composeFormatList(to), cc: composeFormatList(cc) }
}

// "mailto:a@b.c?subject=Hi&cc=d@e.f&body=..." or a plain address.
export function parseMailto(value) {
  const out = { to: '', cc: '', bcc: '', subject: '', body: '' }
  if (!value) return out
  let v = String(value).trim()
  if (!/^mailto:/i.test(v)) { out.to = v; return out }
  v = v.slice(7)
  const q = v.indexOf('?')
  const dec = x => { try { return decodeURIComponent(x.replace(/\+/g, '%20')) } catch { return x } }
  out.to = dec(q >= 0 ? v.slice(0, q) : v)
  if (q >= 0) {
    for (const pair of v.slice(q + 1).split('&')) {
      const [k, val = ''] = pair.split('=')
      const key = k.toLowerCase()
      if (key === 'to') out.to = [out.to, dec(val)].filter(Boolean).join(', ')
      else if (key in out) out[key] = dec(val)
    }
  }
  return out
}

// Modes that reopen a message as it was: a draft, or a sent message edited
// as new. From, recipients, subject and body come from the original.
const REOPEN = new Set(['draft', 'edit-as-new'])

// Picks the From entry and address.
//   original: a read message for reply modes, else null.
//   draftFrom: the From of a draft being reopened.
// Returns { index, address }. address is "" for a wildcard with no name part.
export function pickFrom(identities, { mode = 'new', original = null, draftFrom = '' } = {}) {
  if (draftFrom) {
    const m = matchReplyFrom(identities, [draftFrom])
    if (m) return m
  }
  if (original && mode !== 'new' && !REOPEN.has(mode)) {
    const m = matchReplyFrom(identities, replyCandidates(original))
    if (m) return m
  }
  const index = defaultIdentityIndex(identities)
  const id = identities[index]
  return { index, address: id && !isWildcardEmail(id.email) ? id.email : '' }
}

// Everything compose.init returns except draftId, attachments and maxBytes.
//   mode, original (from composeReadMessage, for reply/forward/draft),
//   identities (non-empty), signaturePrefs, composePrefs, user, timeZone,
//   lang (display.language: the quote line and forward header language),
//   to (mailto for new; the list address for a Reply to List), subject and body (mode new only; other modes keep their
//   own subject), source ({ folder, uid } of the original)
export function buildComposeMessage({
  mode = 'new', original = null, identities, signaturePrefs = {}, composePrefs = {}, user = '',
  timeZone = 'UTC', lang = 'en', to = '', subject = '', body = '', source = null
}) {
  const from = pickFrom(identities, { mode, original, draftFrom: REOPEN.has(mode) ? original?.from?.[0]?.address : '' })
  const identity = identities[from.index]
  // "" for a wildcard with no name part yet; the user types it.
  const fromAddress = from.address
  const message = {
    from: fromAddress, to: '', cc: '', bcc: '', subject: '', body: '', attachments: [],
    priority: 'normal', requestMdn: !!composePrefs.requestMdn,
    inReplyTo: null, references: [], source: null
  }
  let quote = ''
  if (REOPEN.has(mode) && original) {
    message.to = composeFormatList(original.to)
    message.cc = composeFormatList(original.cc)
    message.bcc = composeFormatList(original.bcc)
    message.subject = original.subject
    message.body = String(original.text || '').replace(/\r\n/g, '\n')
    // Edit as new: a copy of a sent message. It starts a new thread and
    // leaves the original where it is.
    if (mode === 'edit-as-new') return { identity: from.index, message, signature: null }
    message.inReplyTo = original.inReplyTo
    message.references = original.references
    // Where the reopened draft lives, so send and discard can remove it.
    if (source) message.source = { folder: source.folder, uid: source.uid, mode: 'draft' }
    return { identity: from.index, message, signature: null }
  }
  if (mode === 'new') {
    const mt = parseMailto(to)
    Object.assign(message, { to: mt.to, cc: mt.cc, bcc: mt.bcc, subject: subject || mt.subject })
    quote = String(body || mt.body || '').replace(/\r\n/g, '\n')
  } else if (mode === 'reply' || mode === 'reply-all') {
    Object.assign(message, replyRecipients(original, mode, {
      identities, user, includeSelf: !!composePrefs.includeSelfReplyAll, from: fromAddress
    }))
    // Reply to List: a `to` in the URL (the List-Post address, plain or
    // mailto:) replaces the usual recipient. Subject, quote and threading stay.
    if (mode === 'reply' && to) message.to = parseMailto(to).to
    message.subject = replySubject(original.subject)
    quote = replyQuote(original, { citationStyle: composePrefs.citationStyle, timeZone, lang })
  } else if (mode === 'forward') {
    message.subject = forwardSubject(original.subject)
    quote = forwardText(original, { timeZone, lang })
  } else if (mode === 'forward-attachment') {
    message.subject = forwardSubject(original.subject)
  }
  if (original && mode !== 'new') {
    message.inReplyTo = original.messageId
    const refs = [...(original.references || [])]
    if (original.messageId && !refs.includes(original.messageId)) refs.push(original.messageId)
    message.references = refs.slice(-1000)
    if (source) message.source = { folder: source.folder, uid: source.uid, mode }
  }
  if (mode === 'forward' || mode === 'forward-attachment') {
    // A forward is a new thread; only reply modes set In-Reply-To.
    message.inReplyTo = null
    message.references = []
  }
  // signature.enabled false: the user turned the automatic signature off.
  const chunk = signaturePrefs.enabled === false ? '' : signatureChunk(identity?.signature)
  if (mode === 'new' && quote) {
    // A mailto body is the user's text, not a quote: the signature goes after it.
    message.body = quote + chunk
    return { identity: from.index, message, signature: chunk ? { start: quote.length, end: quote.length + chunk.length } : null }
  }
  const laid = layoutBody({ quote, chunk, sigFirst: !!signaturePrefs.sigFirst })
  message.body = laid.body
  return { identity: from.index, message, signature: chunk ? laid.range : null }
}
