// boomail's SMTP sender. It talks only to the local Postfix submission
// service on port 587: EHLO, STARTTLS, AUTH PLAIN, MAIL FROM, RCPT TO, DATA.
//
//   const smtp = new SmtpClient({ host: '127.0.0.1', port: 587, user, password })
//   await smtp.send({ from: 'ann@example.com', to: ['bo@example.com'], raw })
//   await smtp.quit()
//
// The connection stays open between sends and reopens when Postfix drops it.

import { BoomailError } from '#shared/errors.js'
import { openSocket, upgradeSocket } from './socket.js'

// Bytes of a message with dot-stuffing and CRLF line ends, ending in
// CRLF . CRLF. Bare LF and bare CR become CRLF.
export function dotStuff(raw) {
  const src = Buffer.isBuffer(raw) ? raw : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  const out = Buffer.allocUnsafe(src.length * 2 + 5)
  let o = 0
  let bol = true
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === 13) {
      out[o++] = 13
      out[o++] = 10
      if (src[i + 1] === 10) i++
      bol = true
      continue
    }
    if (c === 10) {
      out[o++] = 13
      out[o++] = 10
      bol = true
      continue
    }
    if (bol && c === 46) out[o++] = 46
    out[o++] = c
    bol = false
  }
  if (!bol) {
    out[o++] = 13
    out[o++] = 10
  }
  out[o++] = 46
  out[o++] = 13
  out[o++] = 10
  return out.subarray(0, o)
}

// "Ann <ann@example.com>" or "ann@example.com" -> "ann@example.com"
export function bareAddress(a) {
  const s = typeof a === 'object' && a ? a.address : String(a || '')
  const m = /<([^<>]*)>\s*$/.exec(s)
  return (m ? m[1] : s).trim()
}

class Reply {
  constructor(code, lines) {
    this.code = code
    this.lines = lines
  }

  get text() {
    return `${this.code} ${this.lines.join(' ')}`
  }

  // "5.7.1" from "553 5.7.1 <x>: Sender address rejected"
  get enhanced() {
    const m = /^([245]\.\d{1,3}\.\d{1,3})\b/.exec(this.lines[0] || '')
    return m ? m[1] : null
  }
}

export class SmtpClient {
  constructor({
    host = '127.0.0.1', port = 587, name = 'localhost', starttls = true, tls = {}, connect, upgrade,
    user, password, timeout = 60000, log
  } = {}) {
    Object.assign(this, { host, port, name, starttls, tls, connectFn: connect, upgradeFn: upgrade, user, password, timeout, log })
    this.socket = null
    this.ext = new Map()
    this.busy = Promise.resolve()
  }

  get connected() {
    return !!this.socket && !this.closed
  }

  // -- low level ---------------------------------------------------------------

  attach(socket) {
    this.socket = socket
    this.closed = false
    this.buf = ''
    this.lines = []
    this.waiters = []
    this.handlers = {
      data: d => this.onData(d),
      error: e => this.onClose(new BoomailError('MAIL_SERVER', `SMTP connection error: ${e.message}`, { cause: e })),
      close: () => this.onClose(null)
    }
    for (const [k, f] of Object.entries(this.handlers)) socket.on(k, f)
  }

  detach() {
    for (const [k, f] of Object.entries(this.handlers)) this.socket.removeListener(k, f)
  }

  onData(d) {
    this.buf += Buffer.isBuffer(d) ? d.toString('utf8') : String(d)
    let i
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, '')
      this.buf = this.buf.slice(i + 1)
      this.lines.push(line)
      const m = /^(\d{3})([ -]?)(.*)$/.exec(line)
      if (!m) continue
      if (m[2] !== '-') {
        const reply = new Reply(Number(m[1]), this.lines.map(l => l.slice(4)))
        this.lines = []
        const w = this.waiters.shift()
        if (w) w.resolve(reply)
        else if (reply.code === 421) this.onClose(null)
      }
    }
  }

  onClose(error) {
    if (this.closed) return
    this.closed = true
    const err = error || new BoomailError('MAIL_SERVER', 'The mail server closed the connection.')
    for (const w of this.waiters.splice(0)) w.reject(err)
    this.socket?.destroy?.()
  }

  read(what) {
    if (this.closed) return Promise.reject(new BoomailError('MAIL_SERVER', 'SMTP connection closed.'))
    return new Promise((resolve, reject) => {
      const timer = this.timeout && setTimeout(() => {
        reject(new BoomailError('MAIL_SERVER', `The mail server timed out (${what}).`))
        this.onClose(null)
      }, this.timeout)
      this.waiters.push({
        resolve: r => {
          clearTimeout(timer)
          resolve(r)
        },
        reject: e => {
          clearTimeout(timer)
          reject(e)
        }
      })
    })
  }

  async cmd(line, what = line.split(' ')[0]) {
    const p = this.read(what)
    this.socket.write(line + '\r\n')
    return p
  }

  // -- session -----------------------------------------------------------------

  async connect() {
    const socket = await openSocket({ host: this.host, port: this.port, tls: this.tls, connect: this.connectFn })
    this.attach(socket)
    const greeting = await this.read('greeting')
    if (greeting.code !== 220) throw this.error('MAIL_SERVER', 'The mail server refused the connection.', greeting)
    await this.ehlo()
    if (this.starttls) {
      if (!this.ext.has('STARTTLS')) throw new BoomailError('MAIL_SERVER', 'The mail server does not offer STARTTLS.')
      const r = await this.cmd('STARTTLS')
      if (r.code !== 220) throw this.error('MAIL_SERVER', 'STARTTLS failed.', r)
      this.detach()
      this.attach(await upgradeSocket(socket, { host: this.host, tls: this.tls, upgrade: this.upgradeFn }))
      await this.ehlo()
    }
    if (this.user) {
      const auth = (this.ext.get('AUTH') || '').toUpperCase().split(/\s+/)
      if (!auth.includes('PLAIN')) throw new BoomailError('MAIL_SERVER', 'The mail server does not offer AUTH PLAIN.')
      const token = Buffer.from(`\0${this.user}\0${this.password}`, 'utf8').toString('base64')
      const r = await this.cmd(`AUTH PLAIN ${token}`, 'AUTH')
      // 235 per RFC 4954. Postfix's smtp-sink (local tests) answers 250.
      if (r.code < 200 || r.code > 299) throw this.error(r.code === 535 || r.code === 534 ? 'AUTH_FAILED' : 'MAIL_SERVER', 'The mail server refused the login.', r)
    }
  }

  async ehlo() {
    const r = await this.cmd(`EHLO ${this.name}`, 'EHLO')
    if (r.code !== 250) throw this.error('MAIL_SERVER', 'EHLO failed.', r)
    this.ext = new Map()
    for (const l of r.lines.slice(1)) {
      const [k, ...rest] = l.trim().split(/\s+/)
      this.ext.set(k.toUpperCase(), rest.join(' '))
    }
  }

  error(code, message, reply, extra = {}) {
    return new BoomailError(code, message, { detail: { reply: reply?.text, code: reply?.code, enhanced: reply?.enhanced, ...extra } })
  }

  // Sends one message. from: the envelope sender. to: every recipient,
  // Bcc included. raw: the message bytes. Returns { accepted, response }.
  send(msg) {
    const run = this.busy.then(() => this.sendNow(msg))
    this.busy = run.catch(() => {})
    return run
  }

  async sendNow({ from, to, raw }) {
    if (!to?.length) throw new BoomailError('BAD_REQUEST', 'No recipients.', { field: 'to' })
    if (!this.connected) await this.connect()
    const sender = bareAddress(from)
    const data = dotStuff(raw)
    let params = ''
    if (this.ext.has('SIZE')) {
      const max = Number(this.ext.get('SIZE')) || 0
      if (max && raw.byteLength > max) throw new BoomailError('TOO_LARGE', 'The message is larger than the mail server allows.', { detail: { max } })
      params += ` SIZE=${raw.byteLength}`
    }
    if (this.ext.has('8BITMIME') && raw.some?.(b => b > 127)) params += ' BODY=8BITMIME'
    if (this.ext.has('SMTPUTF8') && [...(sender + to.join(''))].some(c => c.charCodeAt(0) > 127)) params += ' SMTPUTF8'
    try {
      const mail = await this.cmd(`MAIL FROM:<${sender}>${params}`, 'MAIL FROM')
      if (mail.code !== 250) {
        // Postfix: 553 5.7.1 <x>: Sender address rejected: not owned by user y
        if (mail.code === 553 || mail.enhanced === '5.7.1' || mail.enhanced === '5.1.8' || mail.enhanced === '5.1.7') {
          throw this.error('SENDER_REFUSED', `The mail server refused the sender ${sender}.`, mail, { address: sender })
        }
        if (mail.code === 552) throw this.error('TOO_LARGE', 'The message is too large.', mail)
        throw this.error('MAIL_SERVER', 'The mail server refused MAIL FROM.', mail)
      }
      const accepted = []
      for (const rcpt of to) {
        const address = bareAddress(rcpt)
        const r = await this.cmd(`RCPT TO:<${address}>`, 'RCPT TO')
        if (r.code !== 250 && r.code !== 251) {
          if (r.code === 452 || r.code === 552) throw this.error('TOO_LARGE', 'Too many recipients or too little space.', r)
          throw this.error('RECIPIENT_REFUSED', `The mail server refused the recipient ${address}.`, r, { address })
        }
        accepted.push(address)
      }
      const go = await this.cmd('DATA')
      if (go.code !== 354) throw this.error('MAIL_SERVER', 'The mail server refused DATA.', go)
      const done = this.read('end of data')
      this.socket.write(data)
      const end = await done
      if (end.code !== 250) {
        if (end.code === 552) throw this.error('TOO_LARGE', 'The message is too large.', end)
        throw this.error('MAIL_SERVER', 'The mail server did not accept the message.', end)
      }
      return { accepted, response: end.text }
    } catch (e) {
      await this.reset()
      throw e
    }
  }

  // RSET after a failed transaction, so the next send starts clean.
  async reset() {
    if (!this.connected) return
    try {
      const r = await this.cmd('RSET')
      if (r.code !== 250) this.onClose(null)
    } catch {
      this.onClose(null)
    }
  }

  async quit() {
    if (!this.connected) return
    try {
      await this.cmd('QUIT')
    } catch {
      // closing anyway
    }
    this.socket?.end?.()
    this.onClose(null)
  }
}
