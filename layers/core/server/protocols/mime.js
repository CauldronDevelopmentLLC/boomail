// boomail's MIME builder. It writes what compose needs and nothing else:
// a UTF-8 text/plain body, base64 attachments, message/rfc822 parts for
// forward as attachment, and read receipts (multipart/report).
//
//   const { raw, messageId } = await buildMessage({
//     from: { name: 'Ann', address: 'ann@example.com' }, to: ['bo@example.com'],
//     subject: 'Hello', text: 'Hi Bo.',
//     attachments: [{ filename: 'a.pdf', contentType: 'application/pdf', data: bytesOrStream }]
//   })
//
// Attachment data is a Uint8Array or an async iterable of chunks (a Node
// stream), so large files are encoded as they are read. messageStream()
// yields the message in chunks; buildMessage() collects them.

import { randomBytes } from 'node:crypto'

const CRLF = '\r\n'
const enc = new TextEncoder()

// ---------------------------------------------------------------------------
// Headers

const clean = s => String(s ?? '').replace(/[\r\n\0]+/g, ' ')
const isAscii = s => ![...s].some(c => c.charCodeAt(0) > 127)

// Splits text into pieces of at most max UTF-8 bytes, never inside a character.
function utf8Chunks(s, max) {
  const out = []
  let cur = ''
  let len = 0
  for (const ch of s) {
    const n = Buffer.byteLength(ch)
    if (len + n > max && cur) {
      out.push(cur)
      cur = ''
      len = 0
    }
    cur += ch
    len += n
  }
  if (cur) out.push(cur)
  return out
}

// RFC 2047 B encoded words, each at most 75 characters.
export function encodeWords(s) {
  return utf8Chunks(s, 45).map(c => `=?UTF-8?B?${Buffer.from(c).toString('base64')}?=`)
}

// An unstructured header value (Subject): plain when it is ASCII, else
// encoded words joined by folding white space.
export function encodeText(value) {
  const s = clean(value)
  if (isAscii(s)) return s
  return encodeWords(s).join(' ')
}

// Folds a header line at spaces so lines stay under 78 characters when they can.
export function foldHeader(name, value) {
  const words = String(value).split(' ')
  const lines = []
  let line = `${name}:`
  for (const w of words) {
    if (line.length + 1 + w.length > 78 && line.length > name.length + 1) {
      lines.push(line)
      line = ' ' + w
    } else {
      line += ' ' + w
    }
  }
  lines.push(line)
  return lines.join(CRLF)
}

const SPECIALS = /[()<>[\]:;@\\,."]/

function encodeName(name) {
  const s = clean(name).trim()
  if (!s) return ''
  if (!isAscii(s)) return encodeWords(s).join(' ')
  if (SPECIALS.test(s)) return `"${s.replace(/[\\"]/g, m => '\\' + m)}"`
  return s
}

// { name, address } or "Name <addr>" or "addr" -> header text.
export function formatAddress(a) {
  if (!a) return ''
  if (typeof a === 'string') {
    const m = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(a)
    a = m ? { name: m[1].replace(/^"(.*)"$/, '$1'), address: m[2] } : { name: '', address: a.trim() }
  }
  const address = clean(a.address).trim()
  const name = encodeName(a.name || '')
  return name ? `${name} <${address}>` : address
}

export function formatAddressList(list) {
  return (Array.isArray(list) ? list : list ? [list] : []).map(formatAddress).filter(Boolean).join(', ')
}

export function bareAddress(a) {
  if (!a) return ''
  if (typeof a === 'object') return String(a.address || '').trim()
  const m = /<([^<>]*)>\s*$/.exec(a)
  return (m ? m[1] : a).trim()
}

// RFC 5322 date: "Sun, 01 Nov 2026 10:00:00 +0000".
export function formatDate(d = new Date()) {
  return d.toUTCString().replace(/GMT$/, '+0000').replace(/^(\w{3}), (\d) /, '$1, 0$2 ')
}

export function makeMessageId(from) {
  const domain = (bareAddress(from).split('@')[1] || 'boomail.local').replace(/[^A-Za-z0-9.-]/g, '') || 'boomail.local'
  return `<${Date.now().toString(36)}.${randomBytes(9).toString('hex')}@${domain}>`
}

const msgIds = v => (Array.isArray(v) ? v : String(v || '').split(/\s+/)).map(x => clean(x).trim()).filter(Boolean)

// A MIME parameter: name="value" for plain ASCII, RFC 2231 name*=UTF-8''...
// (with continuations) otherwise.
export function mimeParam(name, value) {
  const s = clean(value)
  if (isAscii(s) && s.length < 60) return `${name}="${s.replace(/[\\"]/g, m => '\\' + m)}"`
  const encoded = [...Buffer.from(s, 'utf8')]
    .map(b => (/[A-Za-z0-9!#$&+.^_`|~-]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : '%' + b.toString(16).toUpperCase().padStart(2, '0')))
  const pieces = []
  let cur = "UTF-8''"
  for (const e of encoded) {
    if (cur.length + e.length > 60) {
      pieces.push(cur)
      cur = ''
    }
    cur += e
  }
  pieces.push(cur)
  if (pieces.length === 1) return `${name}*=${pieces[0]}`
  return pieces.map((p, i) => `${name}*${i}*=${p}`).join(`;${CRLF} `)
}

// ---------------------------------------------------------------------------
// Body encodings

// Quoted-printable (RFC 2045 6.7) with CRLF line ends and soft breaks at 76.
export function encodeQuotedPrintable(text) {
  const lines = String(text).replace(/\r\n|\r|\n/g, '\n').split('\n')
  const out = []
  for (const line of lines) {
    const bytes = Buffer.from(line, 'utf8')
    let cur = ''
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]
      const last = i === bytes.length - 1
      let t
      if ((b === 0x20 || b === 0x09) && !last) t = String.fromCharCode(b)
      else if (b >= 33 && b <= 126 && b !== 61 && !(b === 46 && i === 0 && cur === '')) t = String.fromCharCode(b)
      else t = '=' + b.toString(16).toUpperCase().padStart(2, '0')
      if (cur.length + t.length > 75) {
        out.push(cur + '=')
        cur = ''
      }
      cur += t
    }
    out.push(cur)
  }
  return out.join(CRLF)
}

// Base64 of a whole buffer in 76-character lines.
export function encodeBase64Lines(bytes) {
  const b64 = Buffer.from(bytes.buffer ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes).toString('base64')
  return b64.replace(/.{76}/g, '$&' + CRLF).replace(/\r\n$/, '')
}

// Base64 in 76-character lines from chunks of any size. 57 bytes make one line.
async function* base64Stream(data) {
  if (data instanceof Uint8Array || typeof data === 'string') {
    const b = typeof data === 'string' ? Buffer.from(data) : data
    for (let i = 0; i < b.length; i += 57 * 1024) yield encodeBase64Lines(b.subarray(i, i + 57 * 1024)) + CRLF
    return
  }
  let carry = Buffer.alloc(0)
  for await (const chunk of data) {
    const b = carry.length ? Buffer.concat([carry, Buffer.from(chunk)]) : Buffer.from(chunk)
    const whole = b.length - (b.length % 57)
    if (whole) yield encodeBase64Lines(b.subarray(0, whole)) + CRLF
    carry = b.subarray(whole)
  }
  if (carry.length) yield encodeBase64Lines(carry) + CRLF
}

function textPart(text, encoding = 'auto') {
  const body = String(text ?? '').replace(/\r\n|\r|\n/g, '\n')
  let cte = encoding
  if (cte === 'auto') {
    const plain = isAscii(body) && body.split('\n').every(l => l.length <= 76 && !/[ \t]$/.test(l))
    if (plain) cte = '7bit'
    else {
      const nonAscii = [...body].filter(c => c.charCodeAt(0) > 127).length
      cte = nonAscii / Math.max(1, body.length) > 0.3 ? 'base64' : 'quoted-printable'
    }
  }
  const headers = ['Content-Type: text/plain; charset=utf-8', `Content-Transfer-Encoding: ${cte}`]
  let out
  if (cte === 'base64') out = encodeBase64Lines(Buffer.from(body, 'utf8'))
  else if (cte === 'quoted-printable') out = encodeQuotedPrintable(body)
  else out = body.split('\n').join(CRLF)
  return { headers, body: out.endsWith(CRLF) ? out : out + CRLF }
}

const boundary = () => `bm_${randomBytes(12).toString('hex')}`

function contentType(t) {
  const s = clean(t || 'application/octet-stream').trim().toLowerCase()
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(s) ? s : 'application/octet-stream'
}

// ---------------------------------------------------------------------------
// Messages

function topHeaders(o, messageId) {
  const h = []
  h.push(foldHeader('From', formatAddress(o.from)))
  if (o.sender) h.push(foldHeader('Sender', formatAddress(o.sender)))
  const to = formatAddressList(o.to)
  if (to) h.push(foldHeader('To', to))
  const cc = formatAddressList(o.cc)
  if (cc) h.push(foldHeader('Cc', cc))
  if (o.keepBcc) {
    const bcc = formatAddressList(o.bcc)
    if (bcc) h.push(foldHeader('Bcc', bcc))
  }
  const replyTo = formatAddressList(o.replyTo)
  if (replyTo) h.push(foldHeader('Reply-To', replyTo))
  h.push(foldHeader('Subject', encodeText(o.subject || '')))
  h.push(`Date: ${formatDate(o.date || new Date())}`)
  h.push(`Message-ID: ${messageId}`)
  const irt = msgIds(o.inReplyTo)
  if (irt.length) h.push(foldHeader('In-Reply-To', irt.join(' ')))
  const refs = msgIds(o.references)
  if (refs.length) h.push(foldHeader('References', refs.join(' ')))
  if (o.receiptTo) h.push(foldHeader('Disposition-Notification-To', formatAddress(o.receiptTo)))
  if (o.priority === 'high') h.push('X-Priority: 1 (Highest)', 'Importance: high')
  if (o.priority === 'low') h.push('X-Priority: 5 (Lowest)', 'Importance: low')
  for (const [k, v] of Object.entries(o.headers || {})) {
    if (/^[A-Za-z0-9-]+$/.test(k) && v !== undefined && v !== null) h.push(foldHeader(k, encodeText(v)))
  }
  h.push(`User-Agent: ${o.userAgent || 'boomail'}`)
  h.push('MIME-Version: 1.0')
  return h
}

// Yields the message as strings and byte chunks.
export async function* messageStream(o) {
  const messageId = o.messageId ? msgIds(o.messageId)[0] : makeMessageId(o.from)
  const head = topHeaders(o, messageId)
  const atts = o.attachments || []
  const msgs = o.messages || []
  const text = textPart(o.text, o.textEncoding)
  if (!atts.length && !msgs.length) {
    yield [...head, ...text.headers, '', ''].join(CRLF)
    yield text.body
    return
  }
  const b = boundary()
  yield [...head, `Content-Type: multipart/mixed; boundary="${b}"`, '', 'This is a multi-part message in MIME format.', ''].join(CRLF)
  yield [`--${b}`, ...text.headers, '', ''].join(CRLF)
  yield text.body
  for (const a of atts) {
    yield CRLF // the CRLF before a boundary belongs to the boundary
    const name = a.filename || 'attachment'
    const disp = a.inline ? 'inline' : 'attachment'
    const h = [
      `--${b}`,
      `Content-Type: ${contentType(a.contentType)}; ${mimeParam('name', name)}`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: ${disp}; ${mimeParam('filename', name)}`
    ]
    if (a.contentId) h.push(`Content-ID: <${clean(a.contentId).replace(/^<|>$/g, '')}>`)
    yield [...h, '', ''].join(CRLF)
    yield* base64Stream(a.data ?? new Uint8Array(0))
  }
  for (const m of msgs) {
    const raw = m.raw instanceof Uint8Array ? Buffer.from(m.raw.buffer, m.raw.byteOffset, m.raw.byteLength) : Buffer.from(String(m.raw))
    const eightBit = raw.some(x => x > 127)
    yield CRLF
    yield [
      `--${b}`,
      'Content-Type: message/rfc822',
      `Content-Transfer-Encoding: ${eightBit ? '8bit' : '7bit'}`,
      `Content-Disposition: attachment; ${mimeParam('filename', m.filename || 'message.eml')}`,
      '', ''
    ].join(CRLF)
    yield raw
    if (!raw.subarray(-2).equals(Buffer.from(CRLF))) yield CRLF
  }
  yield `${CRLF}--${b}--${CRLF}`
}

async function collect(gen) {
  const parts = []
  for await (const c of gen) parts.push(typeof c === 'string' ? Buffer.from(c, 'utf8') : Buffer.from(c))
  const all = Buffer.concat(parts)
  return new Uint8Array(all.buffer, all.byteOffset, all.byteLength)
}

// Builds a message. Options:
//   from, sender, to, cc, bcc, replyTo   addresses: "a@b", "Name <a@b>" or { name, address }
//   subject, text, date, messageId, inReplyTo, references (string or array)
//   priority: 'high' | 'normal' | 'low'; receiptTo: address for Disposition-Notification-To
//   attachments: [{ filename, contentType, data, inline?, contentId? }]
//   messages: [{ raw, filename }] attached as message/rfc822 (forward as attachment)
//   headers: { Name: value } extra headers; keepBcc: write Bcc (for Drafts)
//   textEncoding: 'auto' | 'quoted-printable' | 'base64'
// Returns { raw: Uint8Array, messageId, envelope: { from, to } }. envelope.to
// holds every recipient, Bcc included.
export async function buildMessage(o) {
  const messageId = o.messageId ? msgIds(o.messageId)[0] : makeMessageId(o.from)
  const raw = await collect(messageStream({ ...o, messageId }))
  const all = [o.to, o.cc, o.bcc].flatMap(l => (Array.isArray(l) ? l : l ? [l] : [])).map(bareAddress).filter(Boolean)
  return { raw, messageId, envelope: { from: bareAddress(o.from), to: [...new Set(all)] } }
}

// A read receipt (RFC 8098):
//   from, to (who asked: the Disposition-Notification-To address), subject,
//   text (the human part), original: { messageId, recipient },
//   mode: 'manual' (default) or 'automatic', date, messageId
export function buildReadReceipt(o) {
  const messageId = o.messageId ? msgIds(o.messageId)[0] : makeMessageId(o.from)
  const b = boundary()
  const head = topHeaders({ from: o.from, to: o.to, subject: o.subject || 'Read receipt', date: o.date, references: o.original?.messageId }, messageId)
  const text = textPart(o.text || 'Your message was displayed.')
  const recipient = bareAddress(o.original?.recipient || o.from)
  const mode = o.mode === 'automatic' ? 'automatic-action/MDN-sent-automatically' : 'manual-action/MDN-sent-manually'
  const report = [`Reporting-UA: ${clean(o.reportingUA || 'boomail')}`, `Final-Recipient: rfc822;${recipient}`]
  if (o.original?.recipient) report.splice(1, 0, `Original-Recipient: rfc822;${recipient}`)
  if (o.original?.messageId) report.push(`Original-Message-ID: ${msgIds(o.original.messageId)[0]}`)
  report.push(`Disposition: ${mode}; displayed`)
  const s = [
    ...head,
    `Content-Type: multipart/report; report-type=disposition-notification; boundary="${b}"`,
    '', '',
    `--${b}`, ...text.headers, '', text.body.replace(/\r\n$/, ''),
    `--${b}`, 'Content-Type: message/disposition-notification', 'Content-Transfer-Encoding: 7bit', '', ...report, '',
    `--${b}--`, ''
  ].join(CRLF)
  return { raw: enc.encode(s), messageId }
}
