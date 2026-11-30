// Small helpers for the reader components.

export function addressText(a) {
  if (!a) return ''
  if (a.name && a.address) return `${a.name} <${a.address}>`
  return a.name || a.address
}

export const addressesText = list => (list || []).map(addressText).join(', ')

const pad = n => String(n).padStart(2, '0')

function safeZone(zone) {
  if (!zone) return undefined
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return zone
  } catch {
    return undefined
  }
}

// Formats a date and time with the display prefs: { timezone, dateFormat:
// locale|mdy|dmy|ymd, hour24 }, all in digits ("11/17/2026 3:45 PM",
// "2026-11-17 15:45"). locale is the UI language tag ($t.tag); for
// dateFormat locale it picks the browser's short numeric form.
// offset: minutes east of UTC to show the time at (the sender's), instead
// of display.timezone.
export function formatDate(iso, display = {}, locale = 'en', { offset = null } = {}) {
  let d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  let timeZone = safeZone(display.timezone)
  if (Number.isInteger(offset)) {
    d = new Date(d.getTime() + offset * 60000)
    timeZone = 'UTC'
  }
  const hour12 = !display.hour24
  const lang = locale || 'en'
  if (!display.dateFormat || display.dateFormat === 'locale') {
    return new Intl.DateTimeFormat(lang === 'en' ? undefined : lang, {
      timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12
    }).format(d)
  }
  // Digits from en-US parts: their order and padding are known.
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(d).map(p => [p.type, p.value]))
  const { year, month, day } = parts
  const date = display.dateFormat === 'mdy' ? `${month}/${day}/${year}`
    : display.dateFormat === 'dmy' ? `${day}/${month}/${year}` : `${year}-${month}-${day}`
  const h = Number(parts.hour) % 24
  const m = parts.minute
  // AM / PM in the UI language.
  const period = () => new Intl.DateTimeFormat(lang, { timeZone, hour: 'numeric', hour12: true })
    .formatToParts(d).find(p => p.type === 'dayPeriod')?.value || (h < 12 ? 'AM' : 'PM')
  const time = hour12 ? `${h % 12 || 12}:${m} ${period()}` : `${pad(h)}:${m}`
  return `${date} ${time}`
}

// "UTC+9", "UTC-3:30", "UTC" from minutes east of UTC.
export function offsetText(minutes) {
  if (!minutes) return 'UTC'
  const a = Math.abs(minutes)
  return `UTC${minutes < 0 ? '-' : '+'}${Math.floor(a / 60)}${a % 60 ? ':' + pad(a % 60) : ''}`
}

// The UTC offset in minutes of timeZone at the instant iso.
export function zoneOffset(iso, timeZone) {
  const d = new Date(iso)
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: safeZone(timeZone), hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'
  }).formatToParts(d).map(x => [x.type, Number(x.value)]))
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second)
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000)
}

// The sender's time ("11/18/2026 12:45 AM UTC+9"), or '' when the Date
// header had no zone or the sender's offset equals the user's then.
export function senderDate(iso, offset, display = {}, locale = 'en') {
  if (!Number.isInteger(offset) || Number.isNaN(new Date(iso).getTime())) return ''
  if (offset === zoneOffset(iso, display.timezone)) return ''
  return `${formatDate(iso, display, locale, { offset })} ${offsetText(offset)}`
}

export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/gi

// Splits one line into text and link segments.
export function linkify(line) {
  const out = []
  let last = 0
  for (const m of line.matchAll(URL_RE)) {
    let url = m[0]
    const trail = /[).,;:!?\]}]+$/.exec(url)
    if (trail) url = url.slice(0, -trail[0].length)
    if (m.index > last) out.push({ text: line.slice(last, m.index) })
    out.push({ text: url, href: url })
    last = m.index + url.length
  }
  if (last < line.length) out.push({ text: line.slice(last) })
  return out.length ? out : [{ text: '' }]
}

// Plain text -> [{ level, segments }]. level counts the leading ">" marks.
export function textLines(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map(line => {
    const m = /^((?:>\s?)+)/.exec(line)
    const level = m ? (m[1].match(/>/g) || []).length : 0
    return { level, segments: linkify(line) }
  })
}

// mailto:a@b?subject=x -> a@b, or '' when it is not a plain address.
export function mailtoAddress(url) {
  return mailto(url)?.to || ''
}

// mailto:a@b?subject=x&body=y -> { to, subject?, body? } for href('compose'),
// or null when it is not a plain address. Lengths fit the compose page query.
export function mailto(url) {
  const m = /^mailto:([^?]*)(\?(.*))?$/i.exec(String(url || '').trim())
  if (!m) return null
  let to
  try {
    to = decodeURIComponent(m[1]).trim()
  } catch {
    return null
  }
  if (!/^[^@\s,;<>]+@[^@\s,;<>]+$/.test(to)) return null
  const out = { to }
  for (const pair of (m[3] || '').split('&')) {
    const i = pair.indexOf('=')
    if (i < 0) continue
    const key = pair.slice(0, i).toLowerCase()
    let value
    try {
      value = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, '%20'))
    } catch {
      continue
    }
    if (key === 'subject' && !out.subject) out.subject = value.replace(/[\r\n]+/g, ' ').slice(0, 998)
    if (key === 'body' && !out.body) out.body = value.slice(0, 10000)
  }
  return out
}

// The Mailing List header row, in this order and only what the headers
// give: List Archives, Post to List, Reply to List (a reply addressed to the
// List-Post address), Unsubscribe. Each item is a link (https: opens a tab)
// or a compose: the query for href('compose', ...).
export function listActions(list, { folder, uid } = {}) {
  if (!list) return []
  const out = []
  const item = (id, label, url) => {
    if (/^https?:/i.test(url || '')) return { id, label: `mail.reader.${label}`, tip: `mail.reader.tip.${label}`, kind: 'link', url }
    const mail = mailto(url)
    return mail ? { id, label: `mail.reader.${label}`, tip: `mail.reader.tip.${label}`, kind: 'compose', compose: { mode: 'new', ...mail } } : null
  }
  out.push(item('archive', 'listArchive', list.archive))
  out.push(item('post', 'listPost', list.post))
  const post = mailto(list.post)
  if (post && folder && uid) {
    out.push({ id: 'reply', label: 'mail.reader.listReply', tip: 'mail.reader.tip.listReply', kind: 'compose', compose: { mode: 'reply', folder, uid, to: post.to } })
  }
  out.push(item('unsubscribe', 'listUnsubscribe', list.unsubscribe))
  return out.filter(Boolean)
}

export const isImage = p => /^image\/(png|jpe?g|gif|webp|bmp|avif|x-icon)$/.test(p.contentType)

// contentId -> part URL, for cid: images. partUrl(part) builds the URL.
export function cidMap(parts, partUrl) {
  const map = new Map()
  for (const p of parts || []) {
    if (p.contentId && !map.has(p.contentId)) map.set(p.contentId, partUrl(p.part))
  }
  return map
}

// Relative luminance of #rgb or #rrggbb (0 dark .. 1 light), or null.
export function luminance(color) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color || '').trim())
  if (!m) return null
  const hex = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1]
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// The app theme's colours from its CSS custom properties, for the HTML
// message frame: { background, text, link, quote, dark }.
export function readTheme(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.documentElement || typeof getComputedStyle === 'undefined') return null
  const cs = getComputedStyle(doc.documentElement)
  const v = name => cs.getPropertyValue(name).trim()
  const background = v('--bm-background')
  if (!background) return null
  const lum = luminance(background)
  return { background, text: v('--bm-text'), link: v('--bm-link'), quote: v('--bm-quote1'), dark: lum !== null && lum < 0.2 }
}
