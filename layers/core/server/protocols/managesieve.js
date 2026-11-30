// boomail's ManageSieve client (RFC 5804) for Dovecot Pigeonhole.
//
//   const sv = new ManageSieveClient({ host: '127.0.0.1', port: 4190, user, password })
//   await sv.connect()     // capabilities, optional STARTTLS, AUTHENTICATE PLAIN
//   await sv.listScripts() // [{ name, active }]
//   await sv.logout()
//
// It shares the tokenizer with the IMAP client. Commands run one at a time.

import { BoomailError } from '#shared/errors.js'
import { ResponseReader, Parser, str, quoted, lit, encodeParts } from './tokenizer.js'
import { openSocket, upgradeSocket } from './socket.js'

const FINAL = new Set(['OK', 'NO', 'BYE'])

// One response line: { final: 'OK'|'NO'|'BYE', code: [...] | null, text } or
// { data: [tokens] }.
export function parseSieveLine(buf) {
  const p = new Parser(buf)
  const first = p.token()
  if (typeof first === 'string' && FINAL.has(first.toUpperCase())) {
    let code = null
    let text = ''
    if (p.peek() === 32) p.skipSpace()
    if (p.peek() === 40) code = p.list()
    if (!p.done) text = str(p.token()) || ''
    return { final: first.toUpperCase(), code, text }
  }
  return { data: [first, ...p.all()] }
}

// Pigeonhole error text to [{ line, message }]. Lines look like
// "line 2: error: unexpected end of file." or "error: ...".
export function parseScriptErrors(text) {
  const out = []
  for (const raw of String(text || '').split(/\r?\n/)) {
    const lineText = raw.trim()
    if (!lineText) continue
    const m = /^(?:[^:]*:\s*)?line (\d+):\s*(?:error:\s*)?(.*)$/i.exec(lineText)
    if (m) out.push({ line: Number(m[1]), message: m[2] })
    else if (!/^error: validation failed\.?$/i.test(lineText)) out.push({ line: null, message: lineText.replace(/^error:\s*/i, '') })
  }
  if (!out.length) out.push({ line: null, message: String(text || 'The script is not valid.') })
  return out
}

function codeWord(r) {
  return r.code && r.code.length ? String(r.code[0]).toUpperCase() : null
}

export class ManageSieveClient {
  // timeout: per command. loginTimeout: each login step (greeting, STARTTLS,
  // capabilities, AUTHENTICATE), so a server that accepts the connection but
  // never answers fails fast with MAIL_SERVER. A login fails within about
  // 15 s and a command within 15 s, inside the filters page's 20 s limit.
  constructor({ host = '127.0.0.1', port = 4190, starttls = false, tls = {}, connect, upgrade, user, password, timeout = 15000, loginTimeout = 5000, log } = {}) {
    Object.assign(this, { host, port, starttls, tls, connectFn: connect, upgradeFn: upgrade, user, password, timeout, loginTimeout, log })
    this.caps = {}
    this.queue = []
    this.current = null
    this.closed = true
  }

  async connect() {
    const socket = await openSocket({ host: this.host, port: this.port, tls: this.tls, connect: this.connectFn, timeout: this.loginTimeout || 15000 })
    this.closed = false
    this.attach(socket)
    try {
      await this.login(socket)
    } catch (e) {
      // Close the half-open connection; the caller may retry with a new one.
      this.fail(e)
      throw e
    }
    return this
  }

  async login(socket) {
    const step = { timeout: this.loginTimeout }
    this.readCaps(await this.expect(null, 'greeting', step))
    if (this.starttls) {
      if (!('STARTTLS' in this.caps)) throw new BoomailError('MAIL_SERVER', 'The ManageSieve server does not offer STARTTLS.')
      await this.command(['STARTTLS'], step)
      this.detach()
      this.attach(await upgradeSocket(socket, { host: this.host, tls: this.tls, upgrade: this.upgradeFn, timeout: this.loginTimeout || 15000 }))
      this.readCaps(await this.expect(null, 'capabilities', step))
    }
    const sasl = String(this.caps.SASL || '').toUpperCase().split(/\s+/).filter(Boolean)
    if (!sasl.includes('PLAIN')) {
      const tls = !this.starttls && 'STARTTLS' in this.caps ? ' It offers STARTTLS: set sieve.starttls, or allow plaintext logins on 127.0.0.1.' : ''
      throw new BoomailError('MAIL_SERVER', `The ManageSieve server does not offer AUTHENTICATE PLAIN (SASL: ${sasl.join(' ') || 'none'}).${tls}`,
        { detail: { sasl, starttls: 'STARTTLS' in this.caps } })
    }
    const token = Buffer.from(`\0${this.user}\0${this.password}`, 'utf8').toString('base64')
    try {
      await this.command(['AUTHENTICATE', quoted('PLAIN'), quoted(token)], {
        ...step,
        // RFC 5804 codes for "not with this connection": not a wrong password.
        errors: { default: 'AUTH_FAILED', 'ENCRYPT-NEEDED': 'MAIL_SERVER', 'TRANSITION-NEEDED': 'MAIL_SERVER', 'AUTH-TOO-WEAK': 'MAIL_SERVER', UNAVAILABLE: 'MAIL_SERVER', TRYLATER: 'MAIL_SERVER' }
      })
    } catch (e) {
      // Dovecot without a code: "Plaintext authentication disallowed on non-secure (SSL/TLS) connections."
      if (e.code === 'AUTH_FAILED' && /plaintext|disallowed|ssl|tls|maximum number of connections/i.test(e.detail?.text || '')) {
        throw new BoomailError('MAIL_SERVER', `The ManageSieve server refused the login: ${e.detail.text}`, { detail: e.detail })
      }
      throw e
    }
  }

  attach(socket) {
    this.socket = socket
    this.reader = new ResponseReader(buf => this.onLine(buf))
    this.handlers = {
      data: d => {
        try {
          this.reader.push(d)
        } catch (e) {
          this.fail(new BoomailError('MAIL_SERVER', `ManageSieve protocol error: ${e.message}`))
        }
      },
      error: e => this.fail(new BoomailError('MAIL_SERVER', `ManageSieve connection error: ${e.message}`, { cause: e })),
      close: () => this.fail(null)
    }
    for (const [k, f] of Object.entries(this.handlers)) socket.on(k, f)
  }

  detach() {
    for (const [k, f] of Object.entries(this.handlers)) this.socket.removeListener(k, f)
  }

  fail(error) {
    if (this.closed) return
    this.closed = true
    const err = error || new BoomailError('MAIL_SERVER', 'ManageSieve connection closed.')
    clearTimeout(this.current?.timer)
    if (this.current) this.current.reject(err)
    this.current = null
    for (const c of this.queue.splice(0)) c.reject(err)
    this.socket?.destroy?.()
  }

  readCaps(r) {
    this.caps = {}
    for (const d of r.data) this.caps[String(str(d[0])).toUpperCase()] = d.length > 1 ? str(d[1]) : ''
  }

  onLine(buf) {
    const c = this.current
    let r
    try {
      r = parseSieveLine(buf)
    } catch (e) {
      this.log?.('managesieve: cannot parse line', e)
      return
    }
    if (!c) return
    if (r.data) {
      c.data.push(r.data)
      return
    }
    this.current = null
    clearTimeout(c.timer)
    if (r.final === 'OK') c.resolve({ ...r, data: c.data })
    else {
      const word = codeWord(r)
      const code = (word && c.errors?.[word]) || c.errors?.default || 'MAIL_SERVER'
      c.reject(new BoomailError(code, `${c.name}: ${r.text || r.final}`, { detail: { sieve: r.final, code: word, text: r.text } }))
      if (r.final === 'BYE') this.fail(null)
    }
    this.pump()
  }

  // Waits for a response without sending (the greeting).
  expect(errors, name, { timeout } = {}) {
    return this.enqueue(null, errors, name, timeout)
  }

  // Sends a command. Resolves with { final, code, text, data } on OK.
  command(parts, { errors, timeout } = {}) {
    return this.enqueue(parts, errors, String(parts[0]), timeout)
  }

  enqueue(parts, errors, name, timeout = this.timeout) {
    if (this.closed) return Promise.reject(new BoomailError('MAIL_SERVER', 'ManageSieve connection closed.'))
    return new Promise((resolve, reject) => {
      this.queue.push({ parts, errors, name, resolve, reject, data: [], timeout })
      this.pump()
    })
  }

  pump() {
    if (this.current || !this.queue.length || this.closed) return
    const c = this.current = this.queue.shift()
    if (c.timeout) {
      c.timer = setTimeout(() => {
        if (this.current === c) this.fail(new BoomailError('MAIL_SERVER', `ManageSieve server did not answer in ${c.timeout / 1000} s (${c.name}).`))
      }, c.timeout)
    }
    if (c.parts) for (const seg of encodeParts(c.parts, { literalPlus: true })) this.socket.write(seg)
  }

  async listScripts() {
    const r = await this.command(['LISTSCRIPTS'])
    return r.data.map(d => ({ name: str(d[0]), active: d.length > 1 && String(d[1]).toUpperCase() === 'ACTIVE' }))
  }

  // The script text, or null when there is no such script.
  async getScript(name) {
    try {
      const r = await this.command(['GETSCRIPT', quoted(name)], { errors: { NONEXISTENT: 'NOT_FOUND' } })
      const d = r.data[0]
      return d ? str(d[0]) : ''
    } catch (e) {
      if (e.code === 'NOT_FOUND') return null
      throw e
    }
  }

  // { ok, errors: [{ line, message }] }. A bad script is not an error.
  async checkScript(content) {
    try {
      await this.command(['CHECKSCRIPT', lit(content)], { errors: { default: 'SIEVE_ERROR' } })
      return { ok: true, errors: [] }
    } catch (e) {
      if (e.code !== 'SIEVE_ERROR' || e.detail?.sieve !== 'NO') throw e
      return { ok: false, errors: parseScriptErrors(e.detail.text) }
    }
  }

  async putScript(name, content) {
    try {
      await this.command(['PUTSCRIPT', quoted(name), lit(content)], { errors: { QUOTA: 'TOO_LARGE', 'QUOTA/MAXSIZE': 'TOO_LARGE', default: 'SIEVE_ERROR' } })
    } catch (e) {
      if (e.code === 'SIEVE_ERROR' && e.detail?.sieve === 'NO') {
        const errors = parseScriptErrors(e.detail.text)
        e.detail.line = errors.find(x => x.line)?.line ?? null
        e.detail.errors = errors
      }
      throw e
    }
  }

  setActive(name) {
    return this.command(['SETACTIVE', quoted(name)], { errors: { NONEXISTENT: 'NOT_FOUND' } })
  }

  deleteScript(name) {
    return this.command(['DELETESCRIPT', quoted(name)], { errors: { NONEXISTENT: 'NOT_FOUND', ACTIVE: 'SIEVE_ERROR' } })
  }

  async logout() {
    if (this.closed) return
    try {
      await this.command(['LOGOUT'])
    } catch {
      // the server may close first
    }
    this.socket?.end?.()
    this.fail(null)
  }
}
