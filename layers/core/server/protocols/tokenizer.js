// A streaming reader and parser for IMAP and ManageSieve server responses.
//
// ResponseReader cuts the byte stream into whole responses. A response is one
// line plus any literals ({n} or {n+}) it holds, so a FETCH with a 5 MB body
// arrives as one Buffer. Socket reads can split a response anywhere.
//
// Parser reads tokens from one response:
//   atom    -> string ("OK", "\\Seen", "BODY[HEADER.FIELDS (FROM)]")
//   NIL     -> null
//   quoted  -> string, escapes removed
//   literal -> Buffer (raw bytes)
//   (list)  -> array of tokens
// Response codes ([UIDVALIDITY 3] in IMAP) come from Parser.code().

const CR = 13
const LF = 10
const SP = 32
const DQUOTE = 34
const LPAREN = 40
const RPAREN = 41
const LBRACE = 123
const RBRACE = 125
const LBRACKET = 91
const RBRACKET = 93
const BACKSLASH = 92
const PLUS = 43

export class ProtocolError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ProtocolError'
  }
}

export class ResponseReader {
  // onResponse(buffer) gets each whole response without its final CRLF.
  constructor(onResponse, { maxLine = 1 << 24 } = {}) {
    this.onResponse = onResponse
    this.maxLine = maxLine
    this.buf = Buffer.alloc(0)
    this.pending = []
    this.pendingLen = 0
    this.scan = 0 // where to look for the next CRLF
    this.segStart = 0 // start of the text after the last literal
    this.litEnd = 0 // end of the literal being read
  }

  push(chunk) {
    if (!chunk || !chunk.length) return
    if (!Buffer.isBuffer(chunk)) chunk = Buffer.from(chunk)
    // While a big literal is coming, keep chunks in a list and join once.
    if (this.litEnd > this.buf.length + this.pendingLen + chunk.length) {
      this.pending.push(chunk)
      this.pendingLen += chunk.length
      return
    }
    this.buf = this.buf.length || this.pending.length ? Buffer.concat([this.buf, ...this.pending, chunk]) : chunk
    this.pending = []
    this.pendingLen = 0
    this.drain()
  }

  drain() {
    for (;;) {
      if (this.litEnd > this.buf.length) return
      if (this.scan < this.litEnd) this.scan = this.litEnd
      const idx = this.buf.indexOf('\r\n', this.scan)
      if (idx < 0) {
        this.scan = Math.max(this.segStart, this.buf.length - 1)
        if (this.buf.length - this.segStart > this.maxLine) throw new ProtocolError('Response line too long.')
        return
      }
      const n = literalAt(this.buf, this.segStart, idx)
      if (n !== null) {
        this.litEnd = idx + 2 + n
        this.segStart = this.litEnd
        this.scan = this.litEnd
        continue
      }
      const response = this.buf.subarray(0, idx)
      this.buf = this.buf.subarray(idx + 2)
      this.scan = this.segStart = this.litEnd = 0
      this.onResponse(response)
    }
  }
}

// The size of the literal that ends the line [from, end), or null.
function literalAt(buf, from, end) {
  if (end - from < 3 || buf[end - 1] !== RBRACE) return null
  let i = end - 2
  if (buf[i] === PLUS) i--
  const last = i
  while (i >= from && buf[i] >= 48 && buf[i] <= 57) i--
  if (i === last || i < from || buf[i] !== LBRACE) return null
  return Number(buf.toString('latin1', i + 1, last + 1))
}

const ATOM_STOP = new Set([SP, LPAREN, RPAREN, DQUOTE, CR, LF, RBRACKET])

export class Parser {
  constructor(buf) {
    this.b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
    this.i = 0
  }

  get done() {
    this.skipSpace()
    return this.i >= this.b.length
  }

  peek() {
    return this.b[this.i]
  }

  skipSpace() {
    while (this.b[this.i] === SP) this.i++
  }

  // The next token, or undefined at the end.
  token() {
    this.skipSpace()
    const c = this.b[this.i]
    if (c === undefined) return undefined
    if (c === LPAREN) return this.list()
    if (c === DQUOTE) return this.quoted()
    if (c === LBRACE) return this.literal()
    if (c === RPAREN) throw new ProtocolError(`Unexpected ")" at ${this.i}.`)
    const a = this.atom()
    return a === 'NIL' ? null : a
  }

  // Every token up to the end.
  all() {
    const out = []
    while (!this.done) out.push(this.token())
    return out
  }

  list() {
    this.i++ // (
    const out = []
    for (;;) {
      this.skipSpace()
      const c = this.b[this.i]
      if (c === undefined) throw new ProtocolError('Unclosed list.')
      if (c === RPAREN) {
        this.i++
        return out
      }
      out.push(this.token())
    }
  }

  quoted() {
    this.i++ // "
    const parts = []
    let start = this.i
    for (;;) {
      const c = this.b[this.i]
      if (c === undefined || c === CR || c === LF) throw new ProtocolError('Unclosed quoted string.')
      if (c === BACKSLASH) {
        parts.push(this.b.subarray(start, this.i))
        start = this.i + 1
        this.i += 2
        continue
      }
      if (c === DQUOTE) {
        parts.push(this.b.subarray(start, this.i))
        this.i++
        return Buffer.concat(parts).toString('utf8')
      }
      this.i++
    }
  }

  literal() {
    const close = this.b.indexOf(RBRACE, this.i)
    if (close < 0) throw new ProtocolError('Bad literal.')
    const n = Number(this.b.toString('latin1', this.i + 1, close).replace('+', ''))
    if (!Number.isInteger(n) || this.b[close + 1] !== CR || this.b[close + 2] !== LF) throw new ProtocolError('Bad literal.')
    const start = close + 3
    if (start + n > this.b.length) throw new ProtocolError('Short literal.')
    this.i = start + n
    return this.b.subarray(start, start + n)
  }

  // An atom. "[...]" inside an atom is kept whole, so BODY[HEADER.FIELDS (A B)]<0>
  // is one atom. A "]" ends the atom when it is not inside its own "[".
  atom() {
    this.skipSpace()
    const start = this.i
    for (;;) {
      const c = this.b[this.i]
      if (c === undefined || ATOM_STOP.has(c)) break
      if (c === LBRACKET && this.i > start) {
        const close = this.b.indexOf(RBRACKET, this.i)
        if (close < 0) throw new ProtocolError('Unclosed "[".')
        this.i = close + 1
        continue
      }
      if (c === LBRACE && this.i === start) break
      this.i++
    }
    if (this.i === start) throw new ProtocolError(`Unexpected "${String.fromCharCode(this.b[this.i])}" at ${this.i}.`)
    return this.b.toString('utf8', start, this.i)
  }

  // An IMAP response code: "[" tokens "]". Returns null when there is none.
  code() {
    this.skipSpace()
    if (this.b[this.i] !== LBRACKET) return null
    this.i++
    const out = []
    for (;;) {
      this.skipSpace()
      const c = this.b[this.i]
      if (c === undefined) throw new ProtocolError('Unclosed response code.')
      if (c === RBRACKET) {
        this.i++
        return out
      }
      out.push(this.token())
    }
  }

  // The rest of the line as text.
  rest() {
    this.skipSpace()
    const s = this.b.toString('utf8', this.i)
    this.i = this.b.length
    return s
  }
}

// A token as text: Buffers (literals) are decoded as UTF-8, null stays null.
export function str(tok) {
  if (tok === null || tok === undefined) return null
  if (Buffer.isBuffer(tok)) return tok.toString('utf8')
  return String(tok)
}

// ---------------------------------------------------------------------------
// Writing commands. A command is a list of parts joined by spaces:
//   string           raw text, sent as is ("UID", "FETCH", "1:*", "(FLAGS)")
//   astr(s)          a string: an atom, a quoted string or a literal, as needed
//   quoted(s)        a quoted string, or a literal when it cannot be quoted
//   lit(bytes)       always a literal
//   [part, ...]      a parenthesized list of parts

const LITERAL = Symbol('literal')
const QUOTED = Symbol('quoted')
const ASTRING = Symbol('astring')

export const lit = v => ({ [LITERAL]: true, v })
export const quoted = v => ({ [QUOTED]: true, v })
export const astr = v => ({ [ASTRING]: true, v })

const ATOM_SAFE = /^[!#$&'+,\-./0-9:;<=>?@A-Z^_`a-z|~]+$/
const QUOTE_SAFE = /^[\x20-\x7e]*$/

// Turns parts into segments. Each segment ends where a synchronizing literal
// needs the server's "+" before the client goes on. With literalPlus every
// literal is {n+} and there is one segment.
export function encodeParts(parts, { literalPlus = true } = {}) {
  const segments = []
  let cur = []
  const text = s => cur.push(Buffer.from(s, 'utf8'))
  const literal = bytes => {
    const b = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (literalPlus) {
      text(`{${b.length}+}\r\n`)
      cur.push(b)
    } else {
      text(`{${b.length}}\r\n`)
      segments.push(Buffer.concat(cur))
      cur = [b]
    }
  }
  const one = p => {
    if (Array.isArray(p)) {
      text('(')
      p.forEach((x, i) => {
        if (i) text(' ')
        one(x)
      })
      text(')')
    } else if (typeof p === 'string') {
      text(p)
    } else if (typeof p === 'number') {
      text(String(p))
    } else if (p && p[LITERAL]) {
      literal(p.v)
    } else if (p && (p[QUOTED] || p[ASTRING])) {
      const v = String(p.v)
      if (p[ASTRING] && ATOM_SAFE.test(v) && v.toUpperCase() !== 'NIL') text(v)
      else if (QUOTE_SAFE.test(v) && v.length < 1000) text(`"${v.replace(/[\\"]/g, m => '\\' + m)}"`)
      else literal(v)
    } else {
      throw new Error(`Bad command part: ${String(p)}`)
    }
  }
  parts.forEach((p, i) => {
    if (i) text(' ')
    one(p)
  })
  text('\r\n')
  segments.push(Buffer.concat(cur))
  return segments
}
