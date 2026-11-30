// The message envelope: a message as the model reads it (plan #ai-envelope,
// `envelope` in shared/ai-tools.js). Mail reaches the model only through
// here.
//
//   const env = await buildEnvelope({ folder, fetched, offset, maxChars, quoted, authservId, mine })
//
// fetched is MailStore.fetchMessage()'s result. mine(address) tells the
// user's own addresses (ownAddresses in shared/prefs/identities.js).
//
// Body: the sender's text/plain part when there is one (what the reader's
// Plain text tab shows). Only HTML-only mail is converted, by core's
// html-to-text (body.from 'html'), which drops elements hidden by inline
// style or attribute and writes links as "text [host]". Quoted replies and
// the signature are cut to a marker unless quoted is true. That text (the
// same for the same message and quoted) is the whole body: chars is its
// length, and one part of it is returned with textPart(text, offset,
// maxChars): offset, nextOffset (null at the end), truncated when more
// follows. An offset past the end gives empty text.
//
// The converter is core's htmlToTextInfo(html, { linkHosts, bullets,
// dropHidden }) -> { text, links, hiddenTextRemoved }; a test may pass its
// own as htmlToText.

import PostalMime from 'postal-mime'
import { formatRef, textPart, RESULT_MAX_CHARS, TEXT_MAX_CHARS } from '#shared/ai-tools.js'
import { FLAG_NAMES } from '#shared/adapters.js'
import { htmlToTextInfo } from '#layers/core/server/utils/html-to-text.js'
import { splitRawMessage, rawHeaderList, mimeLeaves, isBodyLeaf, fixEightBit, stripControls, decodeHeaderText } from './mime.js'
import { parseAddressList, authDigestOf } from './headers.js'
import { trimQuotesAndSignature } from './quotes.js'

export const ENVELOPE_MAX_CHARS = RESULT_MAX_CHARS - 500
const ATTACHMENTS_MAX = 200
const HTML_OPTIONS = Object.freeze({ linkHosts: true, bullets: true, dropHidden: true })

const cleanBody = t => stripControls(String(t ?? '').replace(/\r\n?/g, '\n'), { keepNewlines: true })

function isoDate(...values) {
  for (const v of values) {
    if (!v) continue
    const d = new Date(v)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  return new Date(0).toISOString()
}

const firstValue = (list, key) => list.find(h => h.key === key)?.value ?? null
const oneLine = (v, n) => (v == null ? null : decodeHeaderText(v).slice(0, n) || null)
const bare = v => (v == null ? null : (parseAddressList(v)[0]?.address || decodeHeaderText(v).replace(/^</, '').replace(/>$/, '')).slice(0, 1000) || null)

// The whole body (after the quote cut) of each envelope and its part
// request, so a refit cuts again with textPart and nextOffset stays right.
const WHOLE = new WeakMap()

const jsonLength = v => JSON.stringify(v).length

// Keeps the envelope under max characters of JSON. Headers and the
// attachment list are small, so mostly only the body part is cut again,
// from the same offset with a smaller max (textPart, so nextOffset points
// at the rest). Only when even an empty body does not fit are attachments,
// long recipient lists and the subject cut.
export function fitEnvelopeSize(env, max = ENVELOPE_MAX_CHARS) {
  let size = jsonLength(env)
  if (size <= max) return env
  const body = env.body
  const base = () => jsonLength(env) - jsonLength(body.text) + 2
  const room = 2000
  if (base() > max - room) {
    while (base() > max - room && env.attachments.length) env.attachments.pop()
    for (const k of ['cc', 'to']) if (base() > max - room && env.headers[k].length > 5) env.headers[k] = env.headers[k].slice(0, 5)
    if (base() > max - room) env.headers.subject = env.headers.subject.slice(0, 500)
  }
  const whole = WHOLE.get(env)
  if (!whole) return env
  let m = body.text.length
  while ((size = jsonLength(env)) > max && m > 0) {
    const b = base()
    m = Math.min(m - 1, Math.floor(m * 0.98 * Math.max(0, max - b) / Math.max(1, size - b)))
    const part = m > 0 ? textPart(whole.text, whole.offset, m) : null
    setPart(body, part || { text: '', offset: whole.offset, nextOffset: whole.offset < whole.text.length ? whole.offset : null })
  }
  return env
}

function setPart(body, part) {
  body.text = part.text
  body.offset = part.offset
  body.nextOffset = part.nextOffset
  body.truncated = part.nextOffset !== null
}

export async function buildEnvelope({
  folder, fetched, offset = 0, maxChars = TEXT_MAX_CHARS, quoted = false, authservId = '', mine = () => false,
  htmlToText = htmlToTextInfo, fitTo = ENVELOPE_MAX_CHARS
}) {
  const raw = fetched.raw
  const email = await PostalMime.parse(raw)
  const list = rawHeaderList(fixEightBit(splitRawMessage(raw).header))
  const leaves = mimeLeaves(raw)
  const bodies = leaves.filter(isBodyLeaf)
  const hasText = bodies.some(p => p.contentType === 'text/plain')
  const hasHtml = bodies.some(p => p.contentType === 'text/html')

  let from = 'none', text = '', links = 0, hiddenTextRemoved = false
  if (typeof email.text === 'string' && (hasText || !hasHtml)) {
    from = 'text'
    text = cleanBody(email.text)
  } else if (typeof email.html === 'string') {
    const c = await htmlToText(email.html, { ...HTML_OPTIONS })
    from = 'html'
    text = cleanBody(c?.text)
    links = Number.isInteger(c?.links) && c.links >= 0 ? c.links : 0
    hiddenTextRemoved = !!c?.hiddenTextRemoved
  }
  if (from === 'text') links = (text.match(/\bhttps?:\/\/[^\s<>"]+/gi) || []).length

  let quotedCut = false, signatureCut = false
  if (!quoted && text) ({ text, quotedCut, signatureCut } = trimQuotesAndSignature(text))
  else text = text.trim()
  const part = textPart(text, offset, maxChars)

  const fromAddr = parseAddressList(firstValue(list, 'from'))[0] || null
  const env = {
    kind: 'email',
    untrusted: true,
    ref: formatRef({ folder, uidValidity: fetched.uidValidity, uid: fetched.uid }),
    folder,
    flags: FLAG_NAMES.filter(f => fetched.flags.includes(f)),
    size: fetched.size,
    headers: {
      date: isoDate(firstValue(list, 'date'), fetched.internalDate),
      from: fromAddr,
      replyTo: parseAddressList(firstValue(list, 'reply-to'))[0] || null,
      to: parseAddressList(firstValue(list, 'to')).slice(0, 100),
      cc: parseAddressList(firstValue(list, 'cc')).slice(0, 100),
      subject: decodeHeaderText(email.subject ?? firstValue(list, 'subject') ?? '').slice(0, 10000),
      messageId: oneLine(firstValue(list, 'message-id'), 2000),
      inReplyTo: oneLine(firstValue(list, 'in-reply-to'), 2000),
      listId: oneLine(firstValue(list, 'list-id'), 1000),
      deliveredTo: bare(firstValue(list, 'delivered-to')) || bare(firstValue(list, 'x-original-to')),
      fromMe: !!fromAddr?.address && !!mine(fromAddr.address)
    },
    auth: authDigestOf(list, { authservId }),
    attachments: leaves.filter(p => !isBodyLeaf(p)).slice(0, ATTACHMENTS_MAX).map(p => ({
      part: p.section,
      name: p.filename.slice(0, 1000),
      type: p.contentType.slice(0, 200),
      size: p.size
    })),
    body: {
      from, text: part.text, chars: part.chars, offset: part.offset, nextOffset: part.nextOffset, truncated: part.truncated,
      quotedCut, signatureCut, links, hiddenTextRemoved
    }
  }
  WHOLE.set(env, { text, offset: part.offset })
  return fitTo ? fitEnvelopeSize(env, fitTo) : env
}
