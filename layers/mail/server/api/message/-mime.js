// MIME helpers for the reader routes. The leading "-" keeps Nitro from
// treating this file as a route.
//
// walk(raw) lists the leaf parts of a message with their IMAP section
// numbers ("1", "2.1"), so /api/message/part can ask the server for one part
// with fetchPart. postal-mime decodes the body text; this file only finds the
// structure, the part headers and the transfer encodings.

import { decodeWords } from 'postal-mime'

const latin1 = bytes => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')

// Splits raw bytes at the first empty line.
export function splitMessage(bytes) {
  const s = latin1(bytes)
  const m = /\r?\n\r?\n/.exec(s)
  if (!m) {
    // Only headers, or only a body when the first line is not a header.
    if (/^[\x21-\x39\x3b-\x7e]+:/.test(s)) return { header: s, body: bytes.subarray(bytes.length) }
    return { header: '', body: bytes }
  }
  return { header: s.slice(0, m.index), body: bytes.subarray(m.index + m[0].length) }
}

// Header text -> Map of lowercase name -> [raw values], unfolded.
export function parseHeaders(text) {
  const out = new Map()
  const lines = text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)
  for (const line of lines) {
    const i = line.indexOf(':')
    if (i <= 0) continue
    const name = line.slice(0, i).trim().toLowerCase()
    const value = line.slice(i + 1).trim()
    if (!out.has(name)) out.set(name, [])
    out.get(name).push(value)
  }
  return out
}

export const header = (headers, name) => headers.get(name)?.[0] ?? null

// Raw header bytes are latin1 here. Turns 8-bit text back into UTF-8 when it
// is valid UTF-8, which is what most mailers send.
function fixEightBit(s) {
  if (!/[\x80-\xff]/.test(s)) return s
  const b = Buffer.from(s, 'latin1')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b)
  } catch {
    return s
  }
}

// RFC 2231 value: charset'lang'%XX..
function decode2231(v) {
  const m = /^([^']*)'[^']*'(.*)$/.exec(v)
  if (!m) return v
  const bytes = []
  const text = m[2]
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '%' && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 1, i + 3))) {
      bytes.push(parseInt(text.slice(i + 1, i + 3), 16))
      i += 2
    } else bytes.push(text.charCodeAt(i) & 0xff)
  }
  try {
    return new TextDecoder(m[1] || 'utf-8').decode(new Uint8Array(bytes))
  } catch {
    return new TextDecoder('windows-1252').decode(new Uint8Array(bytes))
  }
}

// 'text/plain; charset="utf-8"; name*=...' -> { value: 'text/plain', params }
export function parseParams(raw) {
  const s = raw || ''
  const parts = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '\\' && quoted) { cur += s[++i] ?? ''; continue }
    if (c === '"') { quoted = !quoted; cur += c; continue }
    if (c === ';' && !quoted) { parts.push(cur); cur = ''; continue }
    cur += c
  }
  parts.push(cur)
  const value = (parts.shift() || '').trim().toLowerCase()
  const plain = {}
  const ext = {}
  for (const p of parts) {
    const i = p.indexOf('=')
    if (i < 0) continue
    const key = p.slice(0, i).trim().toLowerCase()
    let v = p.slice(i + 1).trim()
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1)
    const m = /^([^*]+)\*(\d+)?(\*)?$/.exec(key)
    if (m) {
      const k = m[1]
      ;(ext[k] ||= []).push({ n: m[2] === undefined ? 0 : Number(m[2]), v, enc: !!m[3] || (m[2] === undefined) })
    } else plain[key] = v
  }
  const params = {}
  for (const [k, v] of Object.entries(plain)) params[k] = fixEightBit(v)
  for (const [k, pieces] of Object.entries(ext)) {
    pieces.sort((a, b) => a.n - b.n)
    const encoded = pieces[0].enc
    const joined = pieces.map(p => p.v).join('')
    params[k] = encoded ? decode2231(joined) : fixEightBit(joined)
  }
  return { value, params }
}

// Decodes RFC 2047 words in a header value.
export function decodeHeader(v) {
  if (!v) return ''
  try {
    return decodeWords(fixEightBit(v))
  } catch {
    return v
  }
}

// Replaces control characters (C0 and DEL).
export function stripControls(s, by = '') {
  let out = ''
  for (const c of String(s)) {
    const n = c.charCodeAt(0)
    out += n < 32 || n === 127 ? by : c
  }
  return out
}

function partInfo(headers) {
  const ct = parseParams(header(headers, 'content-type') || 'text/plain')
  let contentType = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(ct.value) ? ct.value : 'application/octet-stream'
  const cd = parseParams(header(headers, 'content-disposition') || '')
  const filename = decodeHeader(cd.params.filename || ct.params.name || '')
  const cid = header(headers, 'content-id')
  return {
    contentType,
    params: ct.params,
    charset: ct.params.charset || null,
    disposition: cd.value || null,
    filename: stripControls(filename).slice(0, 1000),
    contentId: cid ? cid.trim().replace(/^<|>$/g, '').slice(0, 1000) : null,
    encoding: (header(headers, 'content-transfer-encoding') || '7bit').trim().toLowerCase()
  }
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Splits a multipart body into its parts (bytes, headers and body each).
function splitMultipart(body, boundary) {
  const s = latin1(body)
  const re = new RegExp(`(^|\\r?\\n)--${escapeRe(boundary)}(--)?[ \\t]*(?=\\r?\\n|$)`, 'g')
  const marks = []
  let m
  while ((m = re.exec(s))) {
    marks.push({ start: m.index, end: m.index + m[0].length, close: !!m[2] })
    if (m[2]) break
  }
  const out = []
  for (let i = 0; i < marks.length; i++) {
    if (marks[i].close) break
    let from = marks[i].end
    if (s[from] === '\r') from++
    if (s[from] === '\n') from++
    const to = i + 1 < marks.length ? marks[i + 1].start : s.length
    out.push(body.subarray(from, Math.max(from, to)))
  }
  return out
}

// Leaf parts of a message, in IMAP section order. Each leaf:
// { section, contentType, charset, disposition, filename, contentId,
//   encoding, size, head (header text), body (still transfer-encoded) }.
// message/rfc822 parts are leaves: their contents are not listed.
export function walk(raw, { maxDepth = 20 } = {}) {
  const leaves = []
  const { header: h, body } = splitMessage(raw)
  const top = partInfo(parseHeaders(h))
  if (top.contentType.startsWith('multipart/') && top.params.boundary) {
    walkMultipart(body, top.params.boundary, '', leaves, maxDepth)
  } else {
    leaves.push(leaf('1', top, body, h))
  }
  return leaves
}

function walkMultipart(body, boundary, prefix, leaves, depth) {
  const parts = splitMultipart(body, boundary)
  parts.forEach((bytes, i) => {
    const section = prefix ? `${prefix}.${i + 1}` : String(i + 1)
    const { header: h, body: b } = splitMessage(bytes)
    const info = partInfo(parseHeaders(h))
    if (info.contentType.startsWith('multipart/') && info.params.boundary && depth > 0) {
      walkMultipart(b, info.params.boundary, section, leaves, depth - 1)
    } else {
      leaves.push(leaf(section, info, b, h))
    }
  })
}

function leaf(section, info, body, head) {
  return { section, ...info, size: decodedSize(body, info.encoding), head, body }
}

function decodedSize(body, encoding) {
  if (encoding === 'base64') {
    const n = latin1(body).replace(/[^A-Za-z0-9+/]/g, '').length
    return Math.floor(n * 3 / 4)
  }
  return body.length
}

// Is this leaf the body text that postal-mime shows, rather than a part?
export function isBodyText(p) {
  return (p.contentType === 'text/plain' || p.contentType === 'text/html') &&
    p.disposition !== 'attachment' && !p.filename
}

// Undo the Content-Transfer-Encoding.
export function decodeTransfer(body, encoding) {
  const enc = (encoding || '').toLowerCase()
  if (enc === 'base64') {
    return new Uint8Array(Buffer.from(latin1(body).replace(/[^A-Za-z0-9+/=]/g, ''), 'base64'))
  }
  if (enc === 'quoted-printable') {
    const s = latin1(body).replace(/=\r?\n/g, '')
    const out = new Uint8Array(s.length)
    let n = 0
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
        out[n++] = parseInt(s.slice(i + 1, i + 3), 16)
        i += 2
      } else out[n++] = s.charCodeAt(i) & 0xff
    }
    return out.slice(0, n)
  }
  return body
}

// True when TextDecoder knows the charset (directly or after the usual
// prefixes are dropped). postal-mime falls back to windows-1252 otherwise.
export function knownCharset(charset) {
  if (!charset) return true
  const c = charset.trim().toLowerCase()
  const tries = [c, c.replace(/^(x-ms-|x-|cs)/, ''), c.replace(/^(x-ms-|x-|cs)/, '').replace(/[\s._]+/g, '-')]
  for (const t of tries) {
    try {
      new TextDecoder(t)
      return true
    } catch { /* try the next form */ }
  }
  if (/^(cp|windows-?)\d+$/.test(c)) {
    try {
      new TextDecoder(`windows-${c.replace(/\D/g, '')}`)
      return true
    } catch { /* unknown */ }
  }
  return false
}

// Image types the browser may show from our origin. Everything else is sent
// as a download.
export const SAFE_INLINE = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif', 'image/x-icon'])

export function safeType(contentType) {
  if (contentType === 'image/jpg' || contentType === 'image/pjpeg') return 'image/jpeg'
  if (SAFE_INLINE.includes(contentType)) return contentType
  if (contentType === 'text/plain') return 'text/plain; charset=utf-8'
  if (contentType === 'application/pdf') return 'application/pdf'
  return null
}

// RFC 6266 Content-Disposition with an ASCII fallback and filename*.
export function disposition(kind, name) {
  const clean = stripControls(name || 'attachment', '_').replace(/["\\/]/g, '_').slice(0, 200)
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean).replace(/['()*!]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`
}
