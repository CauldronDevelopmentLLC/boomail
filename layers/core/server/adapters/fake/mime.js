// Small MIME reader for the fake MailStore. It finds headers, the MIME part
// tree with IMAP section numbers, and the text needed for SORT and SEARCH.
// Bytes are handled as "binary" strings (one char per byte, latin1), so
// string offsets are byte offsets.

export const toBin = bytes => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')
export const fromBin = str => {
  const out = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff
  return out
}

// windows-1252 bytes 0x80-0x9f. Node 20's TextDecoder decodes windows-1252
// as plain latin1, so the fake does it by hand.
const CP1252 = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f' +
  '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178'
const LATIN = new Set(['windows-1252', 'cp1252', 'x-cp1252', 'iso-8859-1', 'iso8859-1', 'latin1', 'l1', 'us-ascii', 'ascii'])

export function decodeCp1252(bin) {
  return bin.replace(/[\x80-\x9f]/g, c => CP1252[c.charCodeAt(0) - 0x80])
}

// Decode bytes (a binary string) in a charset. Unknown charsets fall back to
// windows-1252, like the reader does.
export function decodeCharset(bin, charset = 'utf-8') {
  const bytes = fromBin(bin)
  let cs = String(charset || 'utf-8').trim().toLowerCase().replace(/\*.*$/, '')
  if (LATIN.has(cs)) return decodeCp1252(bin)
  try {
    return new TextDecoder(cs).decode(bytes)
  } catch {
    return decodeCp1252(bin)
  }
}

// Raw 8-bit header text: UTF-8 when it is valid, else windows-1252.
function decodeRaw8bit(bin) {
  if (!/[\x80-\xff]/.test(bin)) return bin
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(fromBin(bin))
  } catch {
    return decodeCp1252(bin)
  }
}

function decodeQ(text) {
  return text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
}

const B64 = s => Buffer.from(s, 'base64').toString('latin1')

// RFC 2047 encoded words. Whitespace between two encoded words is dropped.
export function decodeWords(bin) {
  const text = decodeRaw8bit(bin)
  return text
    .replace(/(=\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=)/g, '$1')
    .replace(/=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g, (_, cs, enc, data) => {
      const bytes = enc.toUpperCase() === 'B' ? B64(data) : decodeQ(data)
      return decodeCharset(bytes, cs)
    })
}

// Split a message (or part) into its header block and body.
// Returns offsets into bin: headerEnd is just past the blank line.
export function splitHeader(bin, start = 0, end = bin.length) {
  let i = start
  if (bin.startsWith('\r\n', i)) return { headerEnd: i + 2, bodyStart: i + 2 }
  if (bin[i] === '\n') return { headerEnd: i + 1, bodyStart: i + 1 }
  const crlf = bin.indexOf('\r\n\r\n', start)
  const lf = bin.indexOf('\n\n', start)
  const a = crlf >= 0 && crlf < end ? crlf + 4 : Infinity
  const b = lf >= 0 && lf < end ? lf + 2 : Infinity
  const at = Math.min(a, b)
  if (at === Infinity) return { headerEnd: end, bodyStart: end }
  return { headerEnd: at, bodyStart: at }
}

// Header lines as [lowercase name, unfolded raw value (binary string)].
export function parseHeaders(bin) {
  const out = []
  for (const line of bin.replace(/\r?\n[ \t]/g, ' ').split(/\r?\n/)) {
    const m = /^([^:\s]+)\s*:\s?(.*)$/.exec(line)
    if (m) out.push([m[1].toLowerCase(), m[2].trim()])
  }
  return out
}

export function header(headers, name) {
  const h = headers.find(([k]) => k === name)
  return h ? h[1] : null
}

// Content-Type or Content-Disposition: { value, params }. Handles quoted
// strings and RFC 2231 (name*=utf-8''..., name*0*=...).
export function parseParams(raw) {
  const parts = []
  let cur = ''
  let q = false
  for (let i = 0; i < (raw || '').length; i++) {
    const c = raw[i]
    if (c === '"' && raw[i - 1] !== '\\') q = !q
    if (c === ';' && !q) { parts.push(cur); cur = '' } else cur += c
  }
  parts.push(cur)
  const value = (parts.shift() || '').trim().toLowerCase()
  const plain = {}
  const ext = {}
  for (const p of parts) {
    const m = /^\s*([^=\s]+)\s*=\s*(.*)$/s.exec(p)
    if (!m) continue
    const key = m[1].toLowerCase()
    let v = m[2].trim()
    if (v.startsWith('"')) v = v.slice(1, v.endsWith('"') ? -1 : undefined).replace(/\\(.)/g, '$1')
    const e = /^([^*]+)\*(\d+)?(\*)?$/.exec(key)
    if (e) {
      const list = ext[e[1]] || (ext[e[1]] = [])
      list.push({ n: Number(e[2] || 0), v, encoded: !!e[3] || (!e[2] && key.endsWith('*')) })
    } else {
      plain[key] = v
    }
  }
  const params = { ...plain }
  for (const [k, list] of Object.entries(ext)) {
    list.sort((x, y) => x.n - y.n)
    let charset = 'utf-8'
    let bin = ''
    list.forEach((x, i) => {
      let v = x.v
      if (x.encoded) {
        if (i === 0) {
          const m = /^([^']*)'[^']*'(.*)$/s.exec(v)
          if (m) { charset = m[1] || 'utf-8'; v = m[2] }
        }
        v = v.replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      }
      bin += v
    })
    params[k] = decodeCharset(bin, charset)
  }
  for (const k of Object.keys(plain)) params[k] = decodeWords(params[k])
  return { value, params }
}

// Addresses. Handles "Name" <a@b>, Name <a@b>, a@b (Name), bare a@b and
// groups (undisclosed-recipients:;). Names are decoded.
export function parseAddresses(raw) {
  if (!raw) return []
  const items = []
  let cur = ''
  let q = false
  let angle = 0
  let paren = 0
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (q) {
      cur += c
      if (c === '\\') { cur += raw[++i] || '' } else if (c === '"') q = false
      continue
    }
    if (c === '"') { q = true; cur += c; continue }
    if (c === '(') paren++
    if (c === ')' && paren) paren--
    if (paren) { cur += c; continue }
    if (c === '<') angle++
    if (c === '>' && angle) angle--
    if (!angle && c === ':' && !cur.includes('<') && !cur.includes('@')) { cur = ''; continue } // group name
    if (!angle && (c === ',' || c === ';')) { items.push(cur); cur = ''; continue }
    cur += c
  }
  items.push(cur)
  const out = []
  for (let item of items) {
    item = item.trim()
    if (!item) continue
    const m = /^(.*)<([^>]*)>\s*(\(.*\))?\s*$/s.exec(item)
    let name = ''
    let address
    if (m) {
      name = m[1].trim()
      address = m[2].trim()
    } else {
      const c = /^([^()]*?)\s*\((.*)\)\s*$/s.exec(item)
      if (c) { address = c[1].trim(); name = c[2].trim() } else address = item
    }
    if (name.startsWith('"') && name.endsWith('"') && name.length >= 2) name = name.slice(1, -1).replace(/\\(.)/g, '$1')
    out.push({ name: decodeWords(name).trim(), address: decodeRaw8bit(address).replace(/\s+/g, '') })
  }
  return out
}

export function parseMessageIds(raw) {
  return raw ? (raw.match(/<[^<>\s]+>/g) || []) : []
}

export function decodeTransfer(bin, encoding) {
  const e = String(encoding || '').trim().toLowerCase()
  if (e === 'base64') return B64(bin.replace(/[^A-Za-z0-9+/=]/g, ''))
  if (e === 'quoted-printable') {
    return bin.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  }
  return bin
}

// The MIME tree. Each node: { start, headerEnd, bodyStart, end, headers,
// type, params, children?, message? }. children for multipart/*, message for
// message/rfc822 (the encapsulated message node).
export function parseMime(bin, start = 0, end = bin.length, depth = 0) {
  const { headerEnd, bodyStart } = splitHeader(bin, start, end)
  const headers = parseHeaders(bin.slice(start, headerEnd))
  const ct = parseParams(header(headers, 'content-type') || 'text/plain; charset=us-ascii')
  const node = { start, headerEnd, bodyStart, end, headers, type: ct.value || 'text/plain', params: ct.params }
  if (depth > 50) return node
  if (node.type.startsWith('multipart/') && node.params.boundary) {
    node.children = []
    const delim = '--' + node.params.boundary
    const lines = []
    let at = bodyStart
    while (at < end) {
      const nl = bin.indexOf('\n', at)
      const lineEnd = nl < 0 || nl >= end ? end : nl + 1
      const line = bin.slice(at, lineEnd).replace(/\r?\n$/, '')
      if (line.startsWith(delim)) {
        const close = line.slice(delim.length).startsWith('--')
        // The CRLF before a boundary belongs to the boundary.
        let before = at
        if (bin[before - 1] === '\n') before--
        if (bin[before - 1] === '\r') before--
        lines.push({ before, after: lineEnd, close })
        if (close) break
      }
      at = lineEnd
    }
    for (let i = 0; i + 1 < lines.length; i++) {
      node.children.push(parseMime(bin, lines[i].after, Math.max(lines[i].after, lines[i + 1].before), depth + 1))
    }
    if (lines.length && !lines[lines.length - 1].close) {
      const last = lines[lines.length - 1]
      node.children.push(parseMime(bin, last.after, end, depth + 1))
    }
  } else if (node.type === 'message/rfc822') {
    node.message = parseMime(bin, bodyStart, end, depth + 1)
  }
  return node
}

// Find a part by IMAP section number ("1", "2.1"). root is the message.
export function findPart(root, section) {
  if (!/^\d+(\.\d+)*$/.test(section)) return null
  const into = (msg, n) => msg.children ? msg.children[n - 1] || null : n === 1 ? msg : null
  const nums = section.split('.').map(Number)
  let node = into(root, nums[0])
  for (const n of nums.slice(1)) {
    if (!node) return null
    if (node.children) node = node.children[n - 1] || null
    else if (node.message) node = into(node.message, n)
    else return null
  }
  return node
}

const isAttachment = n => /^attachment/i.test(header(n.headers, 'content-disposition') || '')

// Decoded text of the text/* leaves, for SEARCH BODY. HTML loses its tags.
export function bodyText(bin, node) {
  if (node.children) return node.children.map(c => bodyText(bin, c)).join('\n')
  if (node.message) return bodyText(bin, node.message)
  if (!node.type.startsWith('text/') || isAttachment(node)) return ''
  const raw = decodeTransfer(bin.slice(node.bodyStart, node.end), header(node.headers, 'content-transfer-encoding'))
  let text = decodeCharset(raw, node.params.charset)
  if (node.type === 'text/html') {
    text = text.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  }
  return text
}

// Subject without Re:, Fwd:, [list] tags and (fwd), lowercased (RFC 5256 base subject).
export function baseSubject(subject) {
  let s = (subject || '').replace(/\s+/g, ' ').trim()
  for (;;) {
    const before = s
    s = s.replace(/\s*\(fwd\)\s*$/i, '')
    s = s.replace(/^(re|fwd?|aw|sv|wg)\s*(\[\d+\])?\s*:\s*/i, '')
    const blob = /^\[[^\][]*\]\s*(.+)$/.exec(s)
    if (blob) s = blob[1]
    if (s === before) break
  }
  return s.toLowerCase()
}

export function parseDate(raw) {
  if (!raw) return null
  const d = new Date(raw.replace(/\([^)]*\)/g, '').trim())
  return Number.isNaN(d.getTime()) ? null : d
}

// Everything the store needs about a message, parsed once.
export function envelope(raw) {
  const bin = toBin(raw)
  const root = parseMime(bin)
  const h = root.headers
  return {
    bin,
    root,
    from: parseAddresses(header(h, 'from')),
    to: parseAddresses(header(h, 'to')),
    cc: parseAddresses(header(h, 'cc')),
    subject: decodeWords(header(h, 'subject') || ''),
    date: parseDate(header(h, 'date')),
    messageId: parseMessageIds(header(h, 'message-id'))[0] || null,
    inReplyTo: parseMessageIds(header(h, 'in-reply-to')),
    references: parseMessageIds(header(h, 'references'))
  }
}
