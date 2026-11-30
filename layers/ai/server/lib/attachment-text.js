// Text from one attachment, for the attachment_text tool (plan #ai-tools):
// PDF with pdfjs-dist, DOCX with node:zlib and our own zip and XML pass, and
// text/*. The only file that loads pdfjs-dist: in a worker thread per PDF
// (see PDF below), with no eval, no font loading and no fetches. Caps on
// input bytes, PDF pages, output characters, worker heap and time.
//
//   const part = decodeAttachmentPart(await mailStore.fetchPart(folder, uid, '2'))
//   const r = await extractAttachmentText(part.data, { type: part.type, name: part.name, charset: part.charset })
//   // { kind: 'pdf' | 'docx' | 'text' | 'html', text, chars, capped, truncated }
// The same bytes always give the same text, so offsets into it are stable.

import { inflateRawSync } from 'node:zlib'
import { Worker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { BoomailError } from '#shared/errors.js'

export const ATTACHMENT_LIMITS = Object.freeze({
  inputBytes: 10 * 1024 * 1024, // decoded attachment
  pdfPages: 50,
  // Whole extracted text kept, so a document can be read in parts with
  // offsets. 1M characters is about 2 MB of string; the PDF worker stops
  // reading pages past it.
  outputChars: 1000000,
  docxXmlBytes: 20 * 1024 * 1024, // inflated word/document.xml
  timeoutMs: 15000
})

// ---------------------------------------------------------------------------
// Plain text helpers (also used by summarize_job): HTML to text with hidden
// elements dropped, entity decoding, clean-up.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '' }

function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ''
    }
    return ENTITIES[e.toLowerCase()] ?? all
  })
}

// Every regex in this file runs on untrusted text up to megabytes long and
// is not covered by the time limit, so each must be linear: no two
// quantifiers that can match the same characters next to each other, and no
// unanchored pattern whose failed match rescans a long run. Trimming runs of
// blanks is done with loops, not with /[ \t]+\n/ (quadratic on a long run
// of spaces that does not end in a newline).

// Drops spaces and tabs at the end of a string (end: true) or the start.
function trimBlanks(s, { start = false, end = true, tabs = true } = {}) {
  let a = 0, b = s.length
  const blank = c => c === 32 || (tabs && c === 9)
  if (start) while (a < b && blank(s.charCodeAt(a))) a++
  if (end) while (b > a && blank(s.charCodeAt(b - 1))) b--
  return a === 0 && b === s.length ? s : s.slice(a, b)
}

// Removes spaces and tabs before each newline.
const trimLineEnds = text => text.split('\n').map(l => trimBlanks(l)).join('\n')

// Control characters out (tabs and newlines stay), blank runs shortened.
export function attachmentTidyText(text) {
  const t = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')
  return trimLineEnds(t).replace(/\n{3,}/g, '\n\n').trim()
}

// Removes every <!-- ... --> comment; an unclosed one runs to the end.
function stripComments(src) {
  let out = '', at = 0
  for (;;) {
    const open = src.indexOf('<!--', at)
    if (open < 0) return out + src.slice(at)
    out += src.slice(at, open)
    const close = src.indexOf('-->', open + 4)
    if (close < 0) return out
    at = close + 3
  }
}

const HIDDEN = /(display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d]*[1-9])|opacity\s*:\s*0(?![.\d]*[1-9]))/i
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr'])
const BLOCK = /^(p|div|br|tr|li|h[1-6]|table|ul|ol|blockquote|section|article|header|footer|pre|hr|dt|dd)$/

// A simple HTML to text pass for mail bodies and HTML attachments. Drops
// script, style, head and elements hidden with CSS or the hidden attribute.
export function attachmentHtmlText(html) {
  const src = stripComments(String(html ?? ''))
  const out = []
  const stack = [] // { tag, hidden }
  let hiddenDepth = 0
  // Attributes start with a blank or "/" and stop at "<", so a failed tag
  // never rescans past the next "<" and the name and attributes never
  // compete for the same characters.
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[\s/][^<>]*)?)>|([^<]+)|</g
  let m
  while ((m = re.exec(src))) {
    if (m[4] !== undefined || m[0] === '<') {
      if (!hiddenDepth) out.push(m[4] !== undefined ? decodeEntities(m[4]).replace(/\s+/g, ' ') : '<')
      continue
    }
    const tag = m[2].toLowerCase()
    if (m[1]) {
      const i = stack.map(s => s.tag).lastIndexOf(tag)
      if (i >= 0) {
        for (const s of stack.splice(i)) if (s.hidden) hiddenDepth--
      }
      if (!hiddenDepth && BLOCK.test(tag)) out.push('\n')
      continue
    }
    const attrs = m[3] || ''
    if (!hiddenDepth && BLOCK.test(tag)) out.push('\n')
    if (VOID.has(tag) || trimBlanks(attrs.replace(/[\r\n\f]/g, ' ')).endsWith('/')) continue
    const hidden = /^(script|style|head|title|template|noscript)$/.test(tag) || /\shidden(\s|=|$)/i.test(attrs) ||
      HIDDEN.test(/style\s*=\s*("[^"]*"|'[^']*')/i.exec(attrs)?.[1] || '')
    stack.push({ tag, hidden })
    if (hidden) hiddenDepth++
  }
  return attachmentTidyText(out.join('').split('\n').map(l => trimBlanks(l, { start: true, tabs: false })).join('\n'))
}

const tooLarge = message => new BoomailError('TOO_LARGE', message)
const unreadable = message => new BoomailError('BAD_REQUEST', message, { field: 'part' })

// ---------------------------------------------------------------------------
// MIME part decoding

const latin1 = bytes => new TextDecoder('latin1').decode(bytes)

function decodeBytes(bytes, charset = 'utf-8') {
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

function headerText(bytes) {
  const t = new TextDecoder('utf-8').decode(bytes)
  return t.includes('\ufffd') ? latin1(bytes) : t
}

// RFC 2047 encoded words.
function decodeWords(value) {
  return String(value ?? '').replace(/=\?([^?\s]+)\?([bqBQ])\?([^?\s]*)\?=(\s+(?==\?))?/g, (all, cs, enc, data) => {
    try {
      const charset = cs.split('*')[0]
      let bytes
      if (enc.toLowerCase() === 'b') bytes = Buffer.from(data, 'base64')
      else bytes = Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1')
      return decodeBytes(bytes, charset)
    } catch {
      return all
    }
  })
}

// "text/plain; charset=utf-8; name*=utf-8''a%20b.txt" -> { value, params }
function parseHeaderValue(value) {
  const parts = []
  let cur = '', quoted = false
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '"' && value[i - 1] !== '\\') quoted = !quoted
    if (ch === ';' && !quoted) { parts.push(cur); cur = '' } else cur += ch
  }
  parts.push(cur)
  const params = {}
  const pieces = {}
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=')
    if (eq < 0) continue
    const key = p.slice(0, eq).trim().toLowerCase()
    let v = p.slice(eq + 1).trim()
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, '$1')
    const m = /^([^*]+)(?:\*(\d+))?(\*)?$/.exec(key)
    if (!m) continue
    ;(pieces[m[1]] ||= []).push({ n: Number(m[2] || 0), v, ext: !!m[3] })
  }
  for (const [k, list] of Object.entries(pieces)) {
    list.sort((a, b) => a.n - b.n)
    let charset = 'utf-8'
    const bytes = []
    let text = ''
    for (const [i, x] of list.entries()) {
      if (!x.ext) { text += decodeBytes(Buffer.from(bytes)) ; bytes.length = 0; text += x.v; continue }
      let v = x.v
      if (i === 0) {
        const m = /^([^']*)'[^']*'(.*)$/.exec(v)
        if (m) { charset = m[1] || 'utf-8'; v = m[2] }
      }
      for (let j = 0; j < v.length; j++) {
        if (v[j] === '%' && /^[0-9a-fA-F]{2}$/.test(v.slice(j + 1, j + 3))) { bytes.push(parseInt(v.slice(j + 1, j + 3), 16)); j += 2 }
        else bytes.push(...Buffer.from(v[j], 'utf-8'))
      }
    }
    if (bytes.length) text += decodeBytes(Buffer.from(bytes), charset)
    params[k] = list.some(x => x.ext) ? text : decodeWords(text)
  }
  return { value: parts[0].trim().toLowerCase(), params }
}

function parseHeaders(text) {
  const out = {}
  for (const line of text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim()
  }
  return out
}

function decodeQuotedPrintable(bytes) {
  const out = new Uint8Array(bytes.length)
  let n = 0
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    if (b === 0x3d) { // '='
      const h = String.fromCharCode(bytes[i + 1] ?? 0, bytes[i + 2] ?? 0)
      if (/^[0-9a-fA-F]{2}$/.test(h)) { out[n++] = parseInt(h, 16); i += 2; continue }
      if (bytes[i + 1] === 0x0d && bytes[i + 2] === 0x0a) { i += 2; continue }
      if (bytes[i + 1] === 0x0a) { i += 1; continue }
    }
    out[n++] = b
  }
  return out.subarray(0, n)
}

// fetchPart()'s { headers, body } -> { type, charset, name, data }. data is
// the decoded bytes. TOO_LARGE over ATTACHMENT_LIMITS.inputBytes.
export function decodeAttachmentPart({ headers, body }, limits = ATTACHMENT_LIMITS) {
  const h = parseHeaders(headerText(headers))
  const ct = parseHeaderValue(h['content-type'] || 'text/plain')
  const cd = parseHeaderValue(h['content-disposition'] || '')
  const enc = (h['content-transfer-encoding'] || '').trim().toLowerCase()
  if (body.length > limits.inputBytes * 1.4 + 4096) throw tooLarge(`The attachment is over ${limits.inputBytes / 1048576} MB.`)
  let data = body
  if (enc === 'base64') data = new Uint8Array(Buffer.from(latin1(body).replace(/[^A-Za-z0-9+/=]/g, ''), 'base64'))
  else if (enc === 'quoted-printable') data = decodeQuotedPrintable(body)
  if (data.length > limits.inputBytes) throw tooLarge(`The attachment is over ${limits.inputBytes / 1048576} MB.`)
  const name = (cd.params.filename || ct.params.name || '').replace(/[\r\n\0]+/g, ' ').trim()
  return { type: ct.value || 'application/octet-stream', charset: ct.params.charset || '', name, data }
}

// ---------------------------------------------------------------------------
// Kind

const TEXT_EXT = /\.(txt|text|csv|tsv|md|markdown|log|ics|vcf|json|xml|yaml|yml|ini|cfg|conf|eml|diff|patch)$/i

export function attachmentKind({ type = '', name = '', data }) {
  const t = String(type).toLowerCase()
  const head = data ? latin1(data.subarray(0, 1024)) : ''
  if (head.includes('%PDF-') || t === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf'
  if (t === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || /\.docx$/i.test(name)) return 'docx'
  if (head.startsWith('PK\x03\x04') && /word\/document\.xml/.test(latin1(data.subarray(Math.max(0, data.length - 65557))))) return 'docx'
  if (t === 'text/html' || t === 'application/xhtml+xml' || /\.x?html?$/i.test(name)) return 'html'
  if (t.startsWith('text/') || TEXT_EXT.test(name)) return 'text'
  return null
}

// ---------------------------------------------------------------------------
// DOCX: the zip central directory, word/document.xml, a text pass.

function zipEntry(data, wanted) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const end = data.length
  let eocd = -1
  for (let i = end - 22; i >= Math.max(0, end - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw unreadable('Not a readable DOCX file (no zip directory).')
  const entries = v.getUint16(eocd + 10, true)
  const cdOffset = v.getUint32(eocd + 16, true)
  if (cdOffset === 0xffffffff || entries === 0xffff) throw unreadable('ZIP64 DOCX files are not supported.')
  let p = cdOffset
  for (let n = 0; n < entries; n++) {
    if (p + 46 > end || v.getUint32(p, true) !== 0x02014b50) throw unreadable('Not a readable DOCX file (bad zip directory).')
    const flags = v.getUint16(p + 8, true)
    const method = v.getUint16(p + 10, true)
    const compSize = v.getUint32(p + 20, true)
    const size = v.getUint32(p + 24, true)
    const nameLen = v.getUint16(p + 28, true)
    const extraLen = v.getUint16(p + 30, true)
    const commentLen = v.getUint16(p + 32, true)
    const local = v.getUint32(p + 42, true)
    const name = new TextDecoder().decode(data.subarray(p + 46, p + 46 + nameLen))
    p += 46 + nameLen + extraLen + commentLen
    if (name !== wanted) continue
    if (flags & 1) throw unreadable('The DOCX file is encrypted.')
    if (local + 30 > end || v.getUint32(local, true) !== 0x04034b50) throw unreadable('Not a readable DOCX file (bad zip entry).')
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
    if (start + compSize > end) throw unreadable('Not a readable DOCX file (cut short).')
    return { method, size, bytes: data.subarray(start, start + compSize) }
  }
  return null
}

function docxXml(data, limits = ATTACHMENT_LIMITS) {
  const e = zipEntry(data, 'word/document.xml')
  if (!e) throw unreadable('Not a DOCX file (no word/document.xml).')
  if (e.size > limits.docxXmlBytes) throw tooLarge('The DOCX text is too large to read.')
  let xml
  if (e.method === 0) xml = e.bytes
  else if (e.method === 8) {
    try {
      xml = inflateRawSync(e.bytes, { maxOutputLength: limits.docxXmlBytes })
    } catch (err) {
      if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) throw tooLarge('The DOCX text is too large to read.')
      throw unreadable('Not a readable DOCX file (bad compressed data).')
    }
  } else throw unreadable('This DOCX compression is not supported.')
  return new TextDecoder('utf-8').decode(xml)
}

// WordprocessingML -> text: w:t runs, tabs, breaks, a newline per paragraph
// and table row. Runs hidden with w:vanish are left out.
export function attachmentWordXmlText(xml) {
  const out = []
  let inT = false, inRun = false, inRPr = false, hidden = false, cells = 0
  // As in attachmentHtmlText: attributes start with a blank and stop at "<".
  const re = /<(\/?)(?:[A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)((?:\s(?:[^<>"']|"[^<"]*"|'[^<']*')*?)?)(\/?)>|([^<]+)/g
  let m
  while ((m = re.exec(xml))) {
    if (m[5] !== undefined) {
      if (inT && !hidden) out.push(decodeEntities(m[5]))
      continue
    }
    const close = !!m[1], tag = m[2], attrs = m[3], selfClose = !!m[4]
    if (close) {
      if (tag === 't') inT = false
      else if (tag === 'r') { inRun = false; hidden = false }
      else if (tag === 'rPr') inRPr = false
      else if (tag === 'p') out.push(cells ? ' ' : '\n') // paragraphs in a table cell join with a space
      else if (tag === 'tc') { cells = Math.max(0, cells - 1); out.push('\t') }
      else if (tag === 'tr') out.push('\n')
      continue
    }
    if (tag === 't' && !selfClose) inT = true
    else if (tag === 'r') { inRun = !selfClose; hidden = false }
    else if (tag === 'rPr' && inRun && !selfClose) inRPr = true
    else if (tag === 'vanish' && inRun && inRPr) hidden = !/\bw?:?val\s*=\s*["'](0|false|off)["']/i.test(attrs)
    else if (!hidden && (tag === 'tab' || tag === 'ptab')) out.push('\t')
    else if (!hidden && (tag === 'br' || tag === 'cr')) out.push('\n')
    else if (tag === 'tc' && !selfClose) cells++
    else if (tag === 'p' && selfClose) out.push(cells ? ' ' : '\n')
  }
  const spacesBeforeTabs = line => line.split('\t').map((p, i, a) => (i < a.length - 1 ? trimBlanks(p, { tabs: false }) : p)).join('\t')
  return trimLineEnds(out.join('').split('\n').map(spacesBeforeTabs).join('\n'))
}

export function attachmentDocxText(data, limits = ATTACHMENT_LIMITS) {
  return attachmentWordXmlText(docxXml(data, limits))
}

// ---------------------------------------------------------------------------
// PDF, in a worker thread
//
// pdfjs runs in its own node:worker_threads Worker per PDF, with a heap cap,
// so a hostile PDF cannot pin the server's event loop or heap. The worker
// gets the bytes (transferred), loads pdfjs inside itself (its in-thread
// "fake worker", no second thread), and has no fetch. The caller terminates
// it on the time limit or when ctx.signal aborts. The worker's source is the
// string below, so no extra file needs the pdfjs-dist import exception.

export const PDF_WORKER_LIMITS = Object.freeze({ maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 })

const PDF_OPTIONS = Object.freeze({
  isEvalSupported: false,
  disableFontFace: true,
  useSystemFonts: false,
  disableAutoFetch: true,
  disableStream: true,
  disableRange: true,
  useWorkerFetch: false,
  isOffscreenCanvasSupported: false,
  isImageDecoderSupported: false,
  enableXfa: false,
  stopAtErrors: false,
  verbosity: 0,
  // No URLs: pdfjs never fetches fonts, CMaps, ICC or wasm files.
  standardFontDataUrl: null,
  cMapUrl: null,
  wasmUrl: null,
  iccUrl: null
})

const PDF_WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
const noNetwork = () => { throw new Error('No network in the PDF worker.') }
globalThis.fetch = noNetwork
globalThis.XMLHttpRequest = undefined
globalThis.WebSocket = undefined
// Tests only: say so, then block until terminated, so the terminate path runs.
if (workerData.testHang) { parentPort.postMessage({ hanging: true }); for (;;) {} }
;(async () => {
  const { pdfjsUrl, pdfjsWorkerUrl, options, data, maxPages, maxChars } = workerData
  globalThis.pdfjsWorker = await import(pdfjsWorkerUrl)
  const pdfjs = await import(pdfjsUrl)
  const task = pdfjs.getDocument({ ...options, data: new Uint8Array(data) })
  let doc
  try {
    doc = await task.promise
  } catch (e) {
    parentPort.postMessage({ ok: false, reason: e && e.name === 'PasswordException' ? 'password' : 'unreadable' })
    return
  }
  const pages = Math.min(doc.numPages, maxPages)
  let text = '', truncated = doc.numPages > maxPages
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    let t = ''
    for (const it of content.items) {
      if (typeof it.str !== 'string') continue
      t += it.str
      if (it.hasEOL) t += '\\n'
    }
    page.cleanup()
    text += (i > 1 ? '\\n\\n' : '') + t
    if (text.length > maxChars) { truncated = true; text = text.slice(0, maxChars + 1); break }
  }
  parentPort.postMessage({ ok: true, text, truncated, pages: doc.numPages })
})().catch(() => parentPort.postMessage({ ok: false, reason: 'unreadable' }))
`

let pdfjsUrls = null

// File URLs of pdfjs, resolved from this file, for the worker to import().
function pdfjsFiles() {
  if (!pdfjsUrls) {
    const req = createRequire(import.meta.url)
    pdfjsUrls = {
      pdfjsUrl: pathToFileURL(req.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href,
      pdfjsWorkerUrl: pathToFileURL(req.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href
    }
  }
  return pdfjsUrls
}

const aborted = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' })

// { text, truncated, pages }. onWorker(worker) and testHang are for tests.
function pdfText(data, { maxPages, maxChars, timeoutMs, signal, onWorker, testHang = false }) {
  if (signal?.aborted) return Promise.reject(aborted())
  const bytes = data.slice() // its own buffer, transferred to the worker
  const worker = new Worker(PDF_WORKER_SOURCE, {
    eval: true,
    env: {},
    resourceLimits: PDF_WORKER_LIMITS,
    workerData: { ...pdfjsFiles(), options: PDF_OPTIONS, data: bytes, maxPages, maxChars, testHang: !!testHang },
    transferList: [bytes.buffer]
  })
  onWorker?.(worker)
  return new Promise((resolve, reject) => {
    let done = false
    const finish = (fn, v) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
      worker.terminate().catch(() => {})
      fn(v)
    }
    const onAbort = () => finish(reject, aborted())
    const timer = setTimeout(() => finish(reject, tooLarge('Reading the attachment took too long.')), timeoutMs)
    timer.unref?.()
    signal?.addEventListener?.('abort', onAbort, { once: true })
    worker.on('message', m => {
      if (m?.hanging) return
      if (m?.ok) finish(resolve, { text: String(m.text), truncated: !!m.truncated, pages: m.pages })
      else finish(reject, m?.reason === 'password' ? unreadable('The PDF is password protected.') : unreadable('Not a readable PDF file.'))
    })
    worker.on('error', e => finish(reject, e?.code === 'ERR_WORKER_OUT_OF_MEMORY'
      ? tooLarge('The PDF needs too much memory to read.')
      : unreadable('Not a readable PDF file.')))
    worker.on('exit', () => finish(reject, unreadable('Not a readable PDF file.')))
  })
}

// ---------------------------------------------------------------------------
// The entry point

// { kind, text, chars, capped, truncated }. text is the whole extracted text
// unless maxChars cuts it; chars is its length before that cut (at most
// limits.outputChars). capped: extraction stopped at a cap (pages or
// outputChars), so the document holds more than text. truncated: capped, or
// cut at maxChars. BAD_REQUEST (field part) for a type it
// cannot read, TOO_LARGE over a cap or the time limit.
// Tests only: onWorker(worker) sees the PDF worker; testHang makes it block
// until it is terminated.
export async function extractAttachmentText(data, { type = '', name = '', charset = '', maxChars = Infinity, signal, limits = ATTACHMENT_LIMITS, onWorker, testHang } = {}) {
  if (!(data instanceof Uint8Array)) throw new Error('extractAttachmentText needs a Uint8Array.')
  if (data.length > limits.inputBytes) throw tooLarge(`The attachment is over ${limits.inputBytes / 1048576} MB.`)
  const kind = attachmentKind({ type, name, data })
  if (!kind) throw unreadable(`Cannot read ${type || 'this type of'} attachments. Only PDF, DOCX and text work.`)
  let raw, capped = false
  if (kind === 'pdf') {
    const r = await pdfText(data, { maxPages: limits.pdfPages, maxChars: limits.outputChars, timeoutMs: limits.timeoutMs, signal, onWorker, testHang })
    raw = r.text
    capped = r.truncated
  } else {
    if (signal?.aborted) throw aborted()
    if (kind === 'docx') raw = attachmentDocxText(data, limits)
    else if (kind === 'html') raw = attachmentHtmlText(decodeBytes(data, charset))
    else raw = decodeBytes(data, charset)
  }
  let text = attachmentTidyText(raw)
  if (text.length > limits.outputChars) { text = text.slice(0, limits.outputChars); capped = true }
  const chars = text.length
  let truncated = capped
  if (text.length > maxChars) { text = text.slice(0, maxChars); truncated = true }
  return { kind, text, chars, capped, truncated }
}
