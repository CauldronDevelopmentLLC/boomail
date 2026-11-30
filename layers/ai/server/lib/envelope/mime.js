// MIME structure for the envelope (plan #ai-envelope). postal-mime decodes
// the body text and the addresses; this file finds what postal-mime does not
// give: the raw header block in order, and the leaf parts with their IMAP
// section numbers ("1", "2.1"), the same numbers MailStore.fetchPart takes
// (and the reader's part list shows). message/rfc822 parts are leaves.
//
// Mail is hostile input: every regex here is linear (no backtracking over a
// run that can fail later); see test/envelope/hostile.test.js.

import { decodeWords } from 'postal-mime'

const latin1 = bytes => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')

// Raw header bytes come as latin1. 8-bit text that is valid UTF-8 (what
// most mailers send) is turned back into UTF-8.
export function fixEightBit(s) {
  if (!/[\x80-\xff]/.test(s)) return s
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(s, 'latin1'))
  } catch {
    return s
  }
}

// Splits raw bytes at the first empty line: { header: text, body: bytes }.
export function splitRawMessage(bytes) {
  const s = latin1(bytes)
  const m = /\r?\n\r?\n/.exec(s)
  if (!m) {
    if (/^[\x21-\x39\x3b-\x7e]+:/.test(s)) return { header: s, body: bytes.subarray(bytes.length) }
    return { header: '', body: bytes }
  }
  return { header: s.slice(0, m.index), body: bytes.subarray(m.index + m[0].length) }
}

const NAME = /^[\x21-\x39\x3b-\x7e]+$/

// A raw header block -> [{ name, key, value }] in order, top first. name as
// sent, key lowercase, value unfolded and trimmed (not decoded).
export function rawHeaderList(text) {
  const out = []
  const lines = String(text || '').replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)
  for (const line of lines) {
    const i = line.indexOf(':')
    if (i <= 0) continue
    const name = line.slice(0, i).trim()
    if (!NAME.test(name)) continue
    out.push({ name, key: name.toLowerCase(), value: line.slice(i + 1).trim() })
  }
  return out
}

// Replaces C0 controls and DEL. keepNewlines keeps \n and \t.
export function stripControls(s, { keepNewlines = false, by = '' } = {}) {
  let out = ''
  for (const c of String(s ?? '')) {
    const n = c.charCodeAt(0)
    if (keepNewlines && (c === '\n' || c === '\t')) out += c
    else out += n < 32 || n === 127 ? by : c
  }
  return out
}

// Decodes RFC 2047 words, fixes 8-bit text, one line without controls.
export function decodeHeaderText(v) {
  if (!v) return ''
  let s
  try {
    s = decodeWords(fixEightBit(String(v)))
  } catch {
    s = String(v)
  }
  return stripControls(s, { by: ' ' }).replace(/\s+/g, ' ').trim()
}

// RFC 2231 value: charset'lang'%XX..
function decode2231(v) {
  const a = v.indexOf("'")
  const b = a < 0 ? -1 : v.indexOf("'", a + 1)
  if (b < 0) return v
  const charset = v.slice(0, a)
  const t = v.slice(b + 1)
  const bytes = []
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '%' && /^[0-9a-fA-F]{2}$/.test(t.slice(i + 1, i + 3))) {
      bytes.push(parseInt(t.slice(i + 1, i + 3), 16))
      i += 2
    } else bytes.push(t.charCodeAt(i) & 0xff)
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(new Uint8Array(bytes))
  } catch {
    return new TextDecoder('windows-1252').decode(new Uint8Array(bytes))
  }
}

// 'text/plain; charset="utf-8"; name*=...' -> { value: 'text/plain', params }
function parseParams(raw) {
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
    if (m) (ext[m[1]] ||= []).push({ n: m[2] === undefined ? 0 : Number(m[2]), v, enc: !!m[3] || m[2] === undefined })
    else plain[key] = v
  }
  const params = {}
  for (const [k, v] of Object.entries(plain)) params[k] = fixEightBit(v)
  for (const [k, pieces] of Object.entries(ext)) {
    pieces.sort((a, b) => a.n - b.n)
    const joined = pieces.map(p => p.v).join('')
    params[k] = pieces[0].enc ? decode2231(joined) : fixEightBit(joined)
  }
  return { value, params }
}

const first = (list, key) => list.find(h => h.key === key)?.value ?? null
const TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/

function partInfo(list) {
  const ct = parseParams(first(list, 'content-type') || 'text/plain')
  const cd = parseParams(first(list, 'content-disposition') || '')
  const cid = first(list, 'content-id')
  return {
    contentType: TYPE.test(ct.value) ? ct.value : 'application/octet-stream',
    boundary: ct.params.boundary || null,
    disposition: cd.value || null,
    filename: decodeHeaderText(cd.params.filename || ct.params.name || '').slice(0, 1000),
    contentId: cid ? cid.trim().replace(/^</, '').replace(/>$/, '').slice(0, 1000) : null,
    encoding: (first(list, 'content-transfer-encoding') || '7bit').trim().toLowerCase()
  }
}

// Boundary lines by scanning lines, not by one big regex: "--b" or "--b--",
// then only spaces or tabs.
function splitMultipart(body, boundary) {
  const s = latin1(body)
  const open = `--${boundary}`
  const marks = []
  let pos = 0
  while (pos <= s.length) {
    let nl = s.indexOf('\n', pos)
    if (nl < 0) nl = s.length
    const line = s.charCodeAt(nl - 1) === 13 ? s.slice(pos, nl - 1) : s.slice(pos, nl)
    if (line.startsWith(open)) {
      let rest = line.slice(open.length)
      const close = rest.startsWith('--')
      if (close) rest = rest.slice(2)
      if (isBlank(rest)) {
        // The CRLF before a boundary belongs to it.
        const start = pos === 0 ? 0 : pos - (s.charCodeAt(pos - 2) === 13 ? 2 : 1)
        marks.push({ start, end: Math.min(nl + 1, s.length), close })
        if (close) break
      }
    }
    pos = nl + 1
  }
  const out = []
  for (let i = 0; i < marks.length && !marks[i].close; i++) {
    const from = marks[i].end
    const to = i + 1 < marks.length ? marks[i + 1].start : s.length
    out.push(body.subarray(from, Math.max(from, to)))
  }
  return out
}

function isBlank(s) {
  for (let i = 0; i < s.length; i++) if (s[i] !== ' ' && s[i] !== '\t') return false
  return true
}

function decodedSize(body, encoding) {
  if (encoding === 'base64') return Math.floor(latin1(body).replace(/[^A-Za-z0-9+/]/g, '').length * 3 / 4)
  return body.length
}

// Leaf parts in IMAP section order: { section, contentType, disposition,
// filename, contentId, encoding, size }.
export function mimeLeaves(raw, { maxDepth = 20 } = {}) {
  const leaves = []
  const { header, body } = splitRawMessage(raw)
  const top = partInfo(rawHeaderList(header))
  if (top.contentType.startsWith('multipart/') && top.boundary) walk(body, top.boundary, '', leaves, maxDepth)
  else leaves.push(leaf('1', top, body))
  return leaves
}

function walk(body, boundary, prefix, leaves, depth) {
  splitMultipart(body, boundary).forEach((bytes, i) => {
    const section = prefix ? `${prefix}.${i + 1}` : String(i + 1)
    const { header, body: b } = splitRawMessage(bytes)
    const info = partInfo(rawHeaderList(header))
    if (info.contentType.startsWith('multipart/') && info.boundary && depth > 0) walk(b, info.boundary, section, leaves, depth - 1)
    else leaves.push(leaf(section, info, b))
  })
}

function leaf(section, info, body) {
  const { contentType, disposition, filename, contentId, encoding } = info
  return { section, contentType, disposition, filename, contentId, encoding, size: decodedSize(body, encoding) }
}

// The body text postal-mime shows, rather than an attachment (as the reader
// decides).
export function isBodyLeaf(p) {
  return (p.contentType === 'text/plain' || p.contentType === 'text/html') && p.disposition !== 'attachment' && !p.filename
}
