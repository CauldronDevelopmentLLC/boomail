// Turns a fetched message into the mail.get response (shared/api/mail.js).
// The leading "-" keeps Nitro from treating this file as a route.

import PostalMime, { addressParser } from 'postal-mime'
import { FLAG_NAMES } from '#shared/adapters.js'
import { walk, isBodyText, knownCharset, safeType } from './-mime.js'

const clip = (v, n) => (v == null ? '' : String(v)).replace(/[\0]/g, '').slice(0, n)
const oneLine = (v, n) => clip(v, n).replace(/[\r\n\t]+/g, ' ').trim()

// Flattens groups. Broken addresses stay as text.
export function addresses(raw) {
  if (!raw) return []
  let list
  try {
    list = addressParser(raw)
  } catch {
    return [{ name: oneLine(raw, 1000), address: '' }]
  }
  const out = []
  const add = a => out.push({ name: oneLine(a.name, 1000), address: oneLine(a.address, 1000) })
  for (const a of list) {
    if (Array.isArray(a.group)) a.group.forEach(add)
    else add(a)
  }
  return out.filter(a => a.name || a.address).slice(0, 10000)
}

export function flagsObject(list) {
  return Object.fromEntries(FLAG_NAMES.map(f => [f, list.includes(f)]))
}

export function priorityOf(headers) {
  const get = k => headers.find(h => h.key === k)?.value?.trim().toLowerCase()
  const x = get('x-priority')
  if (x) {
    const n = parseInt(x, 10)
    if (n === 1 || n === 2) return 'high'
    if (n === 4 || n === 5) return 'low'
  }
  const imp = get('importance') || get('priority') || get('x-msmail-priority')
  if (imp) {
    if (/^(high|urgent)/.test(imp)) return 'high'
    if (/^(low|non-urgent)/.test(imp)) return 'low'
  }
  return 'normal'
}

// List-* headers hold URLs in angle brackets: <mailto:a@b>, <https://...>.
// The first https: URL wins, then the first mailto:, then anything in <>.
export function listUrl(value) {
  if (!value) return null
  const urls = [...value.matchAll(/<([^>]+)>/g)].map(m => m[1].replace(/\s+/g, ''))
  const pick = urls.find(u => /^https:/i.test(u)) || urls.find(u => /^mailto:/i.test(u)) ||
    urls.find(u => /^http:/i.test(u)) || null
  return pick ? pick.slice(0, 1000) : null
}

export function listHeaders(headers) {
  const get = k => headers.find(h => h.key === k)?.value || null
  const id = get('list-id')
  return {
    id: id ? oneLine(id, 1000) : null,
    post: listUrl(get('list-post')),
    help: listUrl(get('list-help')),
    subscribe: listUrl(get('list-subscribe')),
    unsubscribe: listUrl(get('list-unsubscribe')),
    archive: listUrl(get('list-archive')),
    owner: listUrl(get('list-owner'))
  }
}

export function messageIds(v) {
  if (!v) return []
  const ids = v.match(/<[^<>\s]+>/g)
  return (ids || v.split(/\s+/).filter(Boolean)).slice(0, 1000).map(x => x.slice(0, 2000))
}

// RFC 5322 4.3 zone names, in minutes east of UTC.
const ZONES = { UT: 0, GMT: 0, Z: 0, EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360, PST: -480, PDT: -420 }

// The sender's UTC offset in minutes from the Date header ("+0200" -> 120,
// "EST" -> -300), or null when the header has none, gives "-0000" (no
// zone known) or cannot be read as a date.
export function dateOffset(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return null
  const v = String(value).replace(/\([^)]*\)/g, ' ').trim()
  const m = /(?:^|\s)([+-])(\d{2})(\d{2})$/.exec(v)
  if (m) {
    if (m[0].trim() === '-0000') return null
    const hours = Number(m[2]), minutes = Number(m[3])
    if (hours > 23 || minutes > 59) return null
    return (m[1] === '-' ? -1 : 1) * (hours * 60 + minutes)
  }
  const z = /(?:^|\s)([A-Za-z]{1,3})$/.exec(v)
  return z && Object.hasOwn(ZONES, z[1].toUpperCase()) ? ZONES[z[1].toUpperCase()] : null
}

function isoDate(value, fallback) {
  for (const v of [value, fallback]) {
    if (!v) continue
    const d = new Date(v)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  return new Date(0).toISOString()
}

// The read receipt request, or null when there is none or one was sent.
export function mdnRequest(headers, flags) {
  if (flags.mdnSent || flags.draft) return null
  const v = headers.find(h => h.key === 'disposition-notification-to')?.value
  if (!v) return null
  const a = addresses(v).find(x => /^[^@\s]+@[^@\s]+$/.test(x.address))
  return a ? { to: a } : null
}

// Parses the fetched message. HTML mail opens as HTML.
export async function buildMessage({ folder, fetched }) {
  const raw = fetched.raw
  const email = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer' })
  const headers = email.headers || []
  const get = k => headers.find(h => h.key === k)?.value || null
  const leaves = walk(raw)
  const bodies = leaves.filter(isBodyText)
  const hasHtml = bodies.some(p => p.contentType === 'text/html')
  const hasText = bodies.some(p => p.contentType === 'text/plain')
  const unknown = bodies.map(p => p.charset).find(c => c && !knownCharset(c))
  const flags = flagsObject(fetched.flags)

  const html = hasHtml && typeof email.html === 'string' ? email.html : null
  let text = typeof email.text === 'string' ? email.text : null
  if (!hasText && !hasHtml && bodies.length === 0) text = text ?? ''

  const parts = leaves.filter(p => !isBodyText(p)).slice(0, 1000).map(p => {
    const image = p.contentType.startsWith('image/') && safeType(p.contentType) !== null
    return {
      part: p.section,
      filename: p.filename,
      contentType: p.contentType.slice(0, 200),
      size: p.size,
      inline: image || p.contentId !== null,
      contentId: p.contentId
    }
  })

  return {
    folder,
    uid: fetched.uid,
    uidValidity: fetched.uidValidity,
    messageId: email.messageId ? clip(email.messageId, 2000) : null,
    inReplyTo: email.inReplyTo ? clip(email.inReplyTo, 2000) : null,
    references: messageIds(email.references),
    from: addresses(get('from')),
    to: addresses(get('to')),
    cc: addresses(get('cc')),
    replyTo: addresses(get('reply-to')),
    date: isoDate(get('date'), fetched.internalDate),
    dateOffset: dateOffset(get('date')),
    subject: clip(email.subject || '', 10000),
    priority: priorityOf(headers),
    flags,
    show: html !== null ? 'html' : 'text',
    html,
    text,
    charsetNotice: unknown ? oneLine(`This message says it uses the charset "${unknown}", which boomail does not know. It is shown as windows-1252.`, 1000) : null,
    parts,
    list: listHeaders(headers),
    mdn: mdnRequest(headers, flags)
  }
}
