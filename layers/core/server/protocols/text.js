// Text helpers for the protocol clients: modified UTF-7 folder names
// (RFC 3501 5.1.3) and RFC 2047 encoded words in headers.

// ---------------------------------------------------------------------------
// Modified UTF-7

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,'

export function encodeMailboxName(name) {
  let out = ''
  let run = []
  const flush = () => {
    if (!run.length) return
    const bytes = Buffer.alloc(run.length * 2)
    run.forEach((u, i) => bytes.writeUInt16BE(u, i * 2))
    out += '&' + bytes.toString('base64').replace(/=+$/, '').replace(/\//g, ',') + '-'
    run = []
  }
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i)
    if (c >= 0x20 && c <= 0x7e) {
      flush()
      out += c === 0x26 ? '&-' : name[i]
    } else {
      run.push(c)
    }
  }
  flush()
  return out
}

export function decodeMailboxName(name) {
  return name.replace(/&([^-]*)-/g, (_, b) => {
    if (!b) return '&'
    for (const ch of b) if (!B64.includes(ch)) return `&${b}-`
    const bytes = Buffer.from(b.replace(/,/g, '/'), 'base64')
    let s = ''
    for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(bytes.readUInt16BE(i))
    return s
  })
}

// ---------------------------------------------------------------------------
// RFC 2047 encoded words

function decoderFor(charset) {
  try {
    return new TextDecoder(charset.replace(/\*.*$/, '').trim() || 'utf-8')
  } catch {
    return new TextDecoder('windows-1252')
  }
}

function wordBytes(encoding, text) {
  if (encoding.toUpperCase() === 'B') return Buffer.from(text, 'base64')
  const out = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '_') out.push(0x20)
    else if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) {
      out.push(parseInt(text.slice(i + 1, i + 3), 16))
      i += 2
    } else out.push(text.charCodeAt(i) & 0xff)
  }
  return Buffer.from(out)
}

const WORD = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g

// Decodes encoded words. Adjacent words with the same charset are joined
// before decoding, so a UTF-8 character split across two words survives.
// Whitespace between two encoded words is dropped (RFC 2047 6.2).
export function decodeWords(input) {
  if (input === null || input === undefined) return ''
  let s = String(input)
  if (!s.includes('=?')) return s
  s = s.replace(/\?=\s+=\?/g, '?==?')
  const parts = []
  let last = 0
  let m
  WORD.lastIndex = 0
  while ((m = WORD.exec(s))) {
    if (m.index > last) parts.push({ text: s.slice(last, m.index) })
    const charset = m[1].toLowerCase()
    const bytes = wordBytes(m[2], m[3])
    const prev = parts[parts.length - 1]
    if (prev && prev.charset === charset) prev.bytes = Buffer.concat([prev.bytes, bytes])
    else parts.push({ charset, bytes })
    last = WORD.lastIndex
  }
  if (last < s.length) parts.push({ text: s.slice(last) })
  return parts.map(p => (p.charset ? decoderFor(p.charset).decode(p.bytes) : p.text)).join('')
}

// Header bytes from a literal or a quoted string. Raw 8-bit headers are
// usually UTF-8; when they are not, fall back to Windows-1252.
export function headerText(tok) {
  if (tok === null || tok === undefined) return ''
  if (!Buffer.isBuffer(tok)) return decodeWords(String(tok))
  try {
    return decodeWords(new TextDecoder('utf-8', { fatal: true }).decode(tok))
  } catch {
    return decodeWords(new TextDecoder('windows-1252').decode(tok))
  }
}

// ---------------------------------------------------------------------------
// Dates

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// IMAP INTERNALDATE ("17-Jul-1996 02:44:25 -0700") to a Date, or null.
export function parseInternalDate(s) {
  const m = /^\s*(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(s || '')
  if (!m) return null
  const mon = MONTHS.findIndex(x => x.toLowerCase() === m[2].toLowerCase())
  if (mon < 0) return null
  const off = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9]))
  const t = Date.UTC(+m[3], mon, +m[1], +m[4], +m[5], +m[6]) - off * 60000
  return new Date(t)
}

// A Date to IMAP date-time for APPEND: "01-Nov-2026 10:00:00 +0000".
export function formatInternalDate(d) {
  const p = n => String(n).padStart(2, '0')
  return `${p(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`
}

// A YYYY-MM-DD day to an IMAP SEARCH date ("2-Nov-2026"), or null when it
// is not a real calendar day. The result is always an atom of digits,
// letters and dashes, so it is safe to send as is.
export function formatSearchDate(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd ?? ''))
  if (!m) return null
  const [y, mon, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (y < 1 || mon < 1 || mon > 12 || day < 1) return null
  const d = new Date(Date.UTC(2000, mon - 1, day))
  d.setUTCFullYear(y)
  if (d.getUTCMonth() !== mon - 1 || d.getUTCDate() !== day) return null
  return `${day}-${MONTHS[mon - 1]}-${m[1]}`
}

// An RFC 5322 Date header to a Date, or null when it is broken.
export function parseHeaderDate(s) {
  if (!s) return null
  const clean = String(s).replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
  let t = Date.parse(clean)
  if (Number.isNaN(t)) {
    // "1 Nov 2026 10:00:00 +0000" without the day name, or odd zones like "UT".
    t = Date.parse(clean.replace(/^[A-Za-z]{3},?\s*/, '').replace(/\bUT\b/, 'GMT'))
  }
  if (Number.isNaN(t)) return null
  const d = new Date(t)
  return d.getUTCFullYear() < 1970 || d.getUTCFullYear() > 9999 ? null : d
}
