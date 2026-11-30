// boomail's IMAP client, written for Dovecot 2.4 only.
//
//   const imap = new ImapClient({ host, port, user, password })
//   await imap.connect()          // greeting, optional STARTTLS, LOGIN, capability check
//   await imap.select('INBOX')
//   const uids = await imap.sort(['REVERSE', 'DATE'], ['ALL'])
//   const rows = await imap.fetch(uids.slice(0, 50), ['UID', 'FLAGS', 'ENVELOPE'])
//   await imap.logout()
//
// One command runs at a time; the rest wait in a queue. Untagged responses
// are collected for the running command and also emitted as events:
//   'exists' (count), 'expunge' (seq), 'fetch' ({ seq, ...attrs }),
//   'bye' (text), 'close' (error or null), 'untagged' (response).
// Folder names in and out are plain Unicode; the client converts them to and
// from modified UTF-7.

import { EventEmitter } from 'node:events'
import { BoomailError } from '#shared/errors.js'
import { ResponseReader, Parser, ProtocolError, str, astr, quoted, lit, encodeParts } from './tokenizer.js'
import { openSocket, upgradeSocket } from './socket.js'
import { encodeMailboxName, decodeMailboxName, headerText, formatInternalDate } from './text.js'

export const REQUIRED_CAPABILITIES = Object.freeze([
  'LITERAL+', 'UIDPLUS', 'MOVE', 'SORT', 'THREAD=REFERENCES', 'ESEARCH', 'IDLE', 'SPECIAL-USE', 'STATUS=SIZE'
])

const STATUS_WORDS = new Set(['OK', 'NO', 'BAD', 'BYE', 'PREAUTH'])

// IMAP response codes to boomail error codes.
const CODE_ERRORS = {
  NONEXISTENT: 'NOT_FOUND',
  TRYCREATE: 'NOT_FOUND',
  ALREADYEXISTS: 'FOLDER_EXISTS',
  TOOBIG: 'TOO_LARGE',
  OVERQUOTA: 'TOO_LARGE',
  LIMIT: 'TOO_LARGE',
  AUTHENTICATIONFAILED: 'AUTH_FAILED',
  AUTHORIZATIONFAILED: 'AUTH_FAILED',
  CANNOT: 'BAD_REQUEST'
}

export const mailbox = name => astr(encodeMailboxName(name))

// ---------------------------------------------------------------------------
// Parsing helpers

export function parseResponse(buf) {
  const p = new Parser(buf)
  const tag = p.atom()
  if (tag === '+') return { tag, text: p.rest() }
  if (tag === '*') {
    const first = p.token()
    if (typeof first === 'string' && /^\d+$/.test(first)) {
      const type = p.atom().toUpperCase()
      return { tag, num: Number(first), type, args: p.all() }
    }
    const type = String(first).toUpperCase()
    if (STATUS_WORDS.has(type)) return { tag, type, code: p.code(), text: p.rest() }
    return { tag, type, args: p.all() }
  }
  const type = p.atom().toUpperCase()
  return { tag, type, code: p.code(), text: p.rest() }
}

// "1:3,7,9:10" -> [1, 2, 3, 7, 9, 10]
export function parseUidSet(s, max = 1e6) {
  const out = []
  for (const part of String(s || '').split(',')) {
    if (!part) continue
    const [a, b] = part.split(':').map(Number)
    if (b === undefined) out.push(a)
    else for (let i = Math.min(a, b); i <= Math.max(a, b) && out.length < max; i++) out.push(i)
  }
  return out
}

// [3, 1, 2, 7] -> "1:3,7"
export function formatUidSet(list) {
  if (!list.length) throw new BoomailError('BAD_REQUEST', 'No messages given.')
  const uids = [...new Set(list.map(Number))].sort((a, b) => a - b)
  const out = []
  let start = uids[0]
  let prev = start
  for (let i = 1; i <= uids.length; i++) {
    const u = uids[i]
    if (u === prev + 1) {
      prev = u
      continue
    }
    out.push(start === prev ? String(start) : `${start}:${prev}`)
    start = prev = u
  }
  return out.join(',')
}

// ESEARCH result items (RFC 4731) to { uid, all: [uids], count, min, max }.
// args: the tokens after "* ESEARCH", for example
//   (TAG "A5") UID ALL 4:5,9      or      (TAG "A6") UID COUNT 0
// Items the server left out are left out here too.
export function parseEsearch(args) {
  const out = { uid: false }
  let i = Array.isArray(args[0]) ? 1 : 0 // the (TAG "...") correlator
  for (; i < args.length; i++) {
    const k = String(args[i]).toUpperCase()
    if (k === 'UID') {
      out.uid = true
      continue
    }
    const v = args[++i]
    if (k === 'ALL') out.all = parseUidSet(str(v))
    else if (k === 'COUNT' || k === 'MIN' || k === 'MAX') out[k.toLowerCase()] = Number(v)
  }
  return out
}

function parseAddresses(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const a of list) {
    if (!Array.isArray(a)) continue
    const [name, , mbox, host] = a
    if (host === null || host === undefined) continue // group start or end
    const m = str(mbox)
    const h = str(host)
    out.push({ name: headerText(name).trim(), address: m === null ? '' : h && h !== '.MISSING-HOST-NAME.' ? `${m}@${h}` : m })
  }
  return out
}

export function parseEnvelope(env) {
  if (!Array.isArray(env)) return null
  return {
    date: str(env[0]),
    subject: headerText(env[1]),
    from: parseAddresses(env[2]),
    sender: parseAddresses(env[3]),
    replyTo: parseAddresses(env[4]),
    to: parseAddresses(env[5]),
    cc: parseAddresses(env[6]),
    bcc: parseAddresses(env[7]),
    inReplyTo: str(env[8]),
    messageId: str(env[9])
  }
}

// One FETCH attribute list to an object:
//   { seq, uid, flags, envelope, size, internalDate, sections: { '': Buffer, '2.MIME': Buffer } }
export function parseFetch(seq, list) {
  const out = { seq, sections: {} }
  for (let i = 0; i + 1 < list.length; i += 2) {
    const key = String(list[i]).toUpperCase()
    const v = list[i + 1]
    if (key === 'UID') out.uid = Number(v)
    else if (key === 'FLAGS') out.flags = (v || []).map(String)
    else if (key === 'ENVELOPE') out.envelope = parseEnvelope(v)
    else if (key === 'RFC822.SIZE') out.size = Number(v)
    else if (key === 'INTERNALDATE') out.internalDate = str(v)
    else if (key === 'MODSEQ') out.modseq = Array.isArray(v) ? String(v[0]) : String(v)
    else {
      const m = /^BODY\[(.*)\](<\d+>)?$/.exec(String(list[i]))
      if (m) out.sections[m[1].toUpperCase()] = v === null ? Buffer.alloc(0) : Buffer.isBuffer(v) ? v : Buffer.from(String(v))
    }
  }
  return out
}

// THREAD response lists to trees: [{ uid, children: [...] }]. A thread whose
// root is missing ("((3)(5))") gets uid null.
export function parseThreads(args) {
  const node = list => {
    // list: uid uid (branch)(branch) -> a chain where each uid is the child of the one before.
    let root = null
    let cur = null
    for (const x of list) {
      if (Array.isArray(x)) {
        const child = node(x)
        if (!cur) {
          root = cur = { uid: null, children: [] }
        }
        cur.children.push(child)
      } else {
        const n = { uid: Number(x), children: [] }
        if (!root) root = n
        else cur.children.push(n)
        cur = n
      }
    }
    return root || { uid: null, children: [] }
  }
  return args.filter(Array.isArray).map(node)
}

function errorFor(resp, command, defaults = {}) {
  const word = resp.code && typeof resp.code[0] === 'string' ? resp.code[0].toUpperCase() : null
  const code = (word && defaults[word]) || (word && CODE_ERRORS[word]) || defaults.default || 'MAIL_SERVER'
  return new BoomailError(code, `${command}: ${resp.text || resp.type}`, { detail: { imap: resp.type, code: word, text: resp.text } })
}

// ---------------------------------------------------------------------------

export class ImapClient extends EventEmitter {
  constructor({
    host = '127.0.0.1', port = 143, secure = false, starttls = false, tls = {}, connect, upgrade,
    user, password, timeout = 60000, required = REQUIRED_CAPABILITIES, log, trace
  } = {}) {
    super()
    Object.assign(this, { host, port, secure, starttls, tls, connectFn: connect, upgradeFn: upgrade, user, password, timeout, required, log })
    this.caps = new Set()
    this.queue = []
    this.current = null
    this.nextTag = 0
    this.socket = null
    this.closed = true
    this.selected = null
    this.ns = null
    this.on('error', () => {}) // errors reach callers through promises
    // BOOMAIL_IMAP_TRACE=1 logs every command with its time (to stderr).
    this.trace = trace || (process.env.BOOMAIL_IMAP_TRACE ? m => console.error(m) : null)
  }

  // -- connection --------------------------------------------------------------

  async connect() {
    const socket = await openSocket({ host: this.host, port: this.port, secure: this.secure, tls: this.tls, connect: this.connectFn })
    this.closed = false
    const greeting = new Promise((resolve, reject) => { this.greetingWait = { resolve, reject } })
    this.attach(socket)
    try {
      const g = await this.withTimeout(greeting, 'greeting')
      if (g.type === 'BYE') throw new BoomailError('MAIL_SERVER', `Server refused the connection: ${g.text}`)
      this.readCaps(g.code)
      if (this.starttls) {
        if (!this.caps.size) await this.capability()
        if (!this.caps.has('STARTTLS')) throw new BoomailError('SERVER_CAPABILITY', 'The IMAP server does not offer STARTTLS.')
        await this.run(['STARTTLS'])
        this.detach()
        this.attach(await upgradeSocket(socket, { host: this.host, tls: this.tls, upgrade: this.upgradeFn }))
        this.caps.clear()
        await this.capability()
      }
      if (g.type !== 'PREAUTH') await this.login(this.user, this.password)
    } catch (e) {
      // Close the half-open connection (wrong password, missing capability).
      this.fail(e)
      throw e
    }
    return this
  }

  attach(socket) {
    this.socket = socket
    this.reader = new ResponseReader(buf => this.onResponse(buf))
    this.handlers = {
      data: d => {
        try {
          this.reader.push(d)
        } catch (e) {
          this.fail(new BoomailError('MAIL_SERVER', `IMAP protocol error: ${e.message}`, { cause: e }))
          socket.destroy?.()
        }
      },
      error: e => this.fail(new BoomailError('MAIL_SERVER', `IMAP connection error: ${e.message}`, { cause: e })),
      close: () => this.fail(null)
    }
    for (const [k, f] of Object.entries(this.handlers)) socket.on(k, f)
  }

  detach() {
    for (const [k, f] of Object.entries(this.handlers)) this.socket.removeListener(k, f)
  }

  // The connection is gone: reject everything that waits.
  fail(error) {
    if (this.closed) return
    this.closed = true
    this.selected = null
    const err = error || new BoomailError('MAIL_SERVER', this.byeText ? `IMAP server closed the connection: ${this.byeText}` : 'IMAP connection closed.')
    if (this.greetingWait) this.greetingWait.reject(err)
    this.greetingWait = null
    if (this.current) this.current.reject(err)
    this.current = null
    for (const c of this.queue.splice(0)) c.reject(err)
    this.socket?.destroy?.()
    this.emit('close', error)
  }

  get usable() {
    return !this.closed
  }

  withTimeout(promise, what) {
    if (!this.timeout) return promise
    let timer
    return Promise.race([
      promise,
      new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          const e = new BoomailError('MAIL_SERVER', `IMAP server timed out (${what}).`)
          reject(e)
          this.fail(e)
        }, this.timeout)
      })
    ]).finally(() => clearTimeout(timer))
  }

  // -- responses ---------------------------------------------------------------

  onResponse(buf) {
    let r
    try {
      r = parseResponse(buf)
    } catch (e) {
      this.log?.('imap: cannot parse response', e)
      if (e instanceof ProtocolError && this.current && buf.toString('latin1', 0, 1) !== '*') {
        // A tagged reply we cannot parse still ends the command.
        const tag = buf.toString('latin1').split(' ')[0]
        if (tag === this.current.tag) this.finish({ tag, type: 'BAD', code: null, text: 'Unreadable reply.' })
      }
      return
    }
    if (this.greetingWait && r.tag === '*') {
      const g = this.greetingWait
      this.greetingWait = null
      g.resolve(r)
      return
    }
    if (r.tag === '+') {
      this.current?.onContinue?.(r)
      return
    }
    if (r.tag === '*') {
      this.untagged(r)
      return
    }
    if (this.current && r.tag === this.current.tag) this.finish(r)
  }

  untagged(r) {
    if (this.current) this.current.untagged.push(r)
    if (r.type === 'CAPABILITY') this.setCaps(r.args)
    else if ((r.type === 'OK' || r.type === 'NO') && r.code && String(r.code[0]).toUpperCase() === 'CAPABILITY') this.readCaps(r.code)
    else if (r.type === 'EXISTS') {
      // The open folder changed: callers that cache by folder state check dirty.
      if (this.selected && this.selected.exists !== r.num) {
        this.selected.exists = r.num
        this.selected.dirty = true
      }
      this.emit('exists', r.num)
    } else if (r.type === 'EXPUNGE') {
      if (this.selected) {
        this.selected.exists = Math.max(0, this.selected.exists - 1)
        this.selected.dirty = true
      }
      this.emit('expunge', r.num)
    }
    else if (r.type === 'FETCH') this.emit('fetch', parseFetch(r.num, r.args[0] || []))
    else if (r.type === 'BYE') {
      this.byeText = r.text
      this.emit('bye', r.text)
    }
    this.emit('untagged', r)
  }

  finish(r) {
    const c = this.current
    this.current = null
    if (this.trace) {
      const bytes = c.untagged.length
      this.trace(`imap ${this.user || ''} ${c.tag} ${c.summary} -> ${r.type} ${(performance.now() - c.t0).toFixed(1)} ms, ${bytes} untagged`)
    }
    if (r.code && String(r.code[0]).toUpperCase() === 'CAPABILITY') this.readCaps(r.code)
    if (r.type === 'OK') c.resolve({ ...r, untagged: c.untagged })
    else c.reject(errorFor(r, c.name, c.errors))
    this.pump()
  }

  setCaps(list) {
    this.caps = new Set(list.map(x => String(x).toUpperCase()))
  }

  readCaps(code) {
    if (code && String(code[0]).toUpperCase() === 'CAPABILITY') this.setCaps(code.slice(1))
  }

  // -- commands ----------------------------------------------------------------

  // Queues a command. parts: see encodeParts in tokenizer.js. Resolves with
  // { type, code, text, untagged } on OK; rejects with a BoomailError on NO or
  // BAD. errors maps IMAP response codes to error codes for this command.
  run(parts, { errors, timeout = this.timeout, idle } = {}) {
    if (this.closed) return Promise.reject(new BoomailError('MAIL_SERVER', 'IMAP connection closed.'))
    return new Promise((resolve, reject) => {
      this.queue.push({ parts, errors, resolve, reject, timeout, idle, name: String(parts[0]) === 'UID' ? `UID ${parts[1]}` : String(parts[0]) })
      this.pump()
    })
  }

  pump() {
    if (this.current || !this.queue.length || this.closed) return
    const c = this.current = this.queue.shift()
    c.tag = `A${++this.nextTag}`
    c.untagged = []
    const segments = encodeParts([c.tag, ...c.parts], { literalPlus: this.caps.has('LITERAL+') })
    if (this.trace) {
      c.t0 = performance.now()
      c.summary = c.name === 'LOGIN' ? 'LOGIN ***' : segments[0].toString('utf8', c.tag.length + 1, Math.min(segments[0].length, c.tag.length + 120)).replace(/\r\n.*$/s, '')
    }
    let i = 0
    const send = () => this.socket.write(segments[i++])
    if (c.idle) {
      c.onContinue = () => c.idle(c)
    } else if (segments.length > 1) {
      c.onContinue = () => {
        if (i < segments.length) send()
      }
    }
    // A timer per command. IDLE has none; it ends with DONE.
    if (c.timeout && !c.idle) {
      const timer = setTimeout(() => {
        if (this.current === c) this.fail(new BoomailError('MAIL_SERVER', `IMAP server timed out (${c.name}).`))
      }, c.timeout)
      const { resolve, reject } = c
      c.resolve = v => {
        clearTimeout(timer)
        resolve(v)
      }
      c.reject = e => {
        clearTimeout(timer)
        reject(e)
      }
    }
    send()
  }

  async capability() {
    await this.run(['CAPABILITY'])
    return this.caps
  }

  async login(user, password) {
    if (this.caps.has('LOGINDISABLED')) throw new BoomailError('MAIL_SERVER', 'The IMAP server does not allow LOGIN here. Use STARTTLS.')
    await this.run(['LOGIN', astr(user), astr(password)], { errors: { default: 'AUTH_FAILED', UNAVAILABLE: 'MAIL_SERVER', LIMIT: 'MAIL_SERVER', INUSE: 'MAIL_SERVER' } })
    if (!this.caps.has('IMAP4REV1') && !this.caps.has('IMAP4REV2')) await this.capability()
    // Dovecot sends the full list after login. Check it once here.
    const missing = this.required.filter(x => !this.caps.has(x))
    if (missing.length) {
      throw new BoomailError('SERVER_CAPABILITY', `The IMAP server lacks ${missing.join(', ')}. boomail needs Dovecot 2.4.`, { detail: { missing } })
    }
  }

  // Personal namespace: { prefix, delimiter }.
  async namespace() {
    if (this.ns) return this.ns
    const r = await this.run(['NAMESPACE'])
    const u = r.untagged.find(x => x.type === 'NAMESPACE')
    const personal = u && Array.isArray(u.args[0]) && u.args[0][0]
    this.ns = personal ? { prefix: str(personal[0]) || '', delimiter: str(personal[1]) || '.' } : { prefix: '', delimiter: '.' }
    return this.ns
  }

  // Every folder: [{ path, delimiter, flags: Set, subscribed, status }]
  // status holds the asked items in lower case (messages, unseen, size, ...).
  async list({ reference = '', pattern = '*', status = ['MESSAGES', 'UNSEEN'] } = {}) {
    const extended = this.caps.has('LIST-EXTENDED') && this.caps.has('LIST-STATUS')
    const parts = ['LIST', astr(encodeMailboxName(reference)), astr(encodeMailboxName(pattern))]
    if (extended) parts.push('RETURN', status.length ? ['SUBSCRIBED', 'STATUS', status] : ['SUBSCRIBED'])
    const r = await this.run(parts)
    const rows = new Map()
    for (const u of r.untagged) {
      if (u.type === 'LIST') {
        const [flags, delim, name] = u.args
        const path = decodeMailboxName(str(name))
        const f = new Set((flags || []).map(x => String(x).toLowerCase()))
        rows.set(path, { path, delimiter: str(delim), flags: f, subscribed: f.has('\\subscribed'), status: null })
      }
    }
    for (const u of r.untagged) {
      if (u.type === 'STATUS') {
        const row = rows.get(decodeMailboxName(str(u.args[0])))
        if (row) row.status = statusObject(u.args[1])
      }
    }
    if (!extended) {
      const subs = await this.run(['LSUB', astr(encodeMailboxName(reference)), astr(encodeMailboxName(pattern))])
      for (const u of subs.untagged) {
        const row = u.type === 'LSUB' && rows.get(decodeMailboxName(str(u.args[2])))
        if (row) row.subscribed = true
      }
      if (status.length) {
        for (const row of rows.values()) {
          if (!row.flags.has('\\noselect') && !row.flags.has('\\nonexistent')) row.status = await this.status(row.path, status)
        }
      }
    }
    return [...rows.values()]
  }

  async status(path, items = ['MESSAGES', 'UNSEEN', 'UIDVALIDITY', 'UIDNEXT']) {
    const r = await this.run(['STATUS', mailbox(path), items])
    const u = r.untagged.find(x => x.type === 'STATUS')
    if (!u) throw new BoomailError('NOT_FOUND', `No status for ${path}.`)
    return statusObject(u.args[1])
  }

  create(path) {
    return this.run(['CREATE', mailbox(path)])
  }

  rename(from, to) {
    if (this.selected?.path === from) this.selected = null
    return this.run(['RENAME', mailbox(from), mailbox(to)])
  }

  async delete(path) {
    if (this.selected?.path === path) await this.unselect()
    return this.run(['DELETE', mailbox(path)])
  }

  subscribe(path) {
    return this.run(['SUBSCRIBE', mailbox(path)])
  }

  unsubscribe(path) {
    return this.run(['UNSUBSCRIBE', mailbox(path)])
  }

  // SELECT or EXAMINE. Does nothing when the folder is already open the same way.
  async select(path, { readOnly = false, force = false } = {}) {
    if (!force && this.selected && this.selected.path === path && this.selected.readOnly === readOnly) return this.selected
    this.selected = null
    const r = await this.run([readOnly ? 'EXAMINE' : 'SELECT', mailbox(path)])
    const info = { path, readOnly, exists: 0, uidValidity: null, uidNext: null, flags: [], dirty: false }
    for (const u of r.untagged) {
      if (u.type === 'EXISTS') info.exists = u.num
      else if (u.type === 'FLAGS') info.flags = (u.args[0] || []).map(String)
      else if (u.type === 'OK' && u.code) {
        const k = String(u.code[0]).toUpperCase()
        if (k === 'UIDVALIDITY') info.uidValidity = Number(u.code[1])
        else if (k === 'UIDNEXT') info.uidNext = Number(u.code[1])
      }
    }
    this.selected = info
    return info
  }

  async unselect() {
    if (!this.selected) return
    this.selected = null
    if (this.caps.has('UNSELECT')) await this.run(['UNSELECT'])
    else await this.run(['CLOSE'])
  }

  // UID SORT. keys: ['REVERSE', 'DATE'] and so on. criteria: search parts.
  async sort(keys, criteria = ['ALL']) {
    const r = await this.run(['UID', 'SORT', keys, 'UTF-8', ...criteria])
    const u = r.untagged.find(x => x.type === 'SORT')
    return u ? u.args.map(Number) : []
  }

  // UID THREAD REFERENCES. Returns trees from parseThreads.
  async thread(criteria = ['ALL']) {
    const r = await this.run(['UID', 'THREAD', 'REFERENCES', 'UTF-8', ...criteria])
    const u = r.untagged.find(x => x.type === 'THREAD')
    return u ? parseThreads(u.args) : []
  }

  // UID SEARCH, with ESEARCH (RETURN (ALL)) when the server has it. Returns
  // uids in ascending order.
  async search(criteria = ['ALL']) {
    if (!this.caps.has('ESEARCH')) return this.plainSearch(criteria)
    const r = await this.run(['UID', 'SEARCH', 'RETURN', ['ALL'], 'CHARSET', 'UTF-8', ...criteria])
    const u = r.untagged.find(x => x.type === 'ESEARCH')
    if (u) return parseEsearch(u.args).all || []
    return searchResult(r)
  }

  // The number of messages that match: ESEARCH RETURN (COUNT), so no uid
  // list crosses the wire. Without ESEARCH, a plain UID SEARCH, counted here.
  async count(criteria = ['ALL']) {
    if (!this.caps.has('ESEARCH')) return (await this.plainSearch(criteria)).length
    const r = await this.run(['UID', 'SEARCH', 'RETURN', ['COUNT'], 'CHARSET', 'UTF-8', ...criteria])
    const u = r.untagged.find(x => x.type === 'ESEARCH')
    if (u) return parseEsearch(u.args).count ?? 0
    return searchResult(r).length
  }

  // UID SEARCH without ESEARCH: "* SEARCH 1 4 9".
  async plainSearch(criteria = ['ALL']) {
    return searchResult(await this.run(['UID', 'SEARCH', 'CHARSET', 'UTF-8', ...criteria]))
  }

  // UID FETCH. items: ['UID', 'FLAGS', 'ENVELOPE', 'RFC822.SIZE', 'INTERNALDATE',
  // 'BODY.PEEK[]', 'BODY.PEEK[HEADER.FIELDS (DATE FROM)]']. Returns parseFetch
  // objects for the uids the server knows, in server order.
  async fetch(uids, items) {
    if (!uids.length) return []
    const set = typeof uids === 'string' ? uids : formatUidSet(uids)
    const want = items.some(x => x.toUpperCase() === 'UID') ? items : ['UID', ...items]
    const r = await this.run(['UID', 'FETCH', set, want])
    const out = []
    for (const u of r.untagged) {
      if (u.type === 'FETCH') {
        const f = parseFetch(u.num, u.args[0] || [])
        if (f.uid) out.push(f)
      }
    }
    return out
  }

  // UID STORE. op: '+', '-' or ''. flags: IMAP flag names.
  store(uids, op, flags, { silent = true } = {}) {
    return this.run(['UID', 'STORE', formatUidSet(uids), `${op}FLAGS${silent ? '.SILENT' : ''}`, flags])
  }

  // UID COPY or UID MOVE. Returns { uidValidity, map: Map(old uid -> new uid) }
  // from COPYUID (UIDPLUS).
  async copy(uids, target, { move = false } = {}) {
    const r = await this.run(['UID', move ? 'MOVE' : 'COPY', formatUidSet(uids), mailbox(target)])
    const code = [r.code, ...r.untagged.filter(u => u.type === 'OK').map(u => u.code)]
      .find(c => c && String(c[0]).toUpperCase() === 'COPYUID')
    const map = new Map()
    let uidValidity = null
    if (code) {
      uidValidity = Number(code[1])
      const from = parseUidSet(code[2])
      const to = parseUidSet(code[3])
      from.forEach((u, i) => map.set(u, to[i]))
    }
    return { uidValidity, map }
  }

  move(uids, target) {
    return this.copy(uids, target, { move: true })
  }

  // APPEND with a LITERAL+ literal. Returns { uidValidity, uid } from APPENDUID.
  async append(path, raw, { flags = [], date } = {}) {
    const parts = ['APPEND', mailbox(path)]
    if (flags.length) parts.push(flags)
    if (date) parts.push(quoted(formatInternalDate(date)))
    parts.push(lit(raw))
    const r = await this.run(parts)
    const c = r.code && String(r.code[0]).toUpperCase() === 'APPENDUID' ? r.code : null
    return { uidValidity: c ? Number(c[1]) : null, uid: c ? Number(c[2]) : null }
  }

  expunge(uids) {
    return this.run(['UID', 'EXPUNGE', formatUidSet(uids)])
  }

  // Starts IDLE. Resolves when the server says "+ idling". Untagged EXISTS,
  // EXPUNGE and FETCH arrive as events. Call done() to end it.
  idle() {
    return new Promise((resolve, reject) => {
      let started = false
      const finished = this.run(['IDLE'], {
        timeout: 0,
        idle: c => {
          if (started) return
          started = true
          let sent = false
          resolve({
            finished,
            done: () => {
              if (!sent && !this.closed && this.current === c) {
                sent = true
                this.socket.write('DONE\r\n')
              }
              return finished
            }
          })
        }
      })
      finished.catch(e => {
        if (!started) reject(e)
      })
    })
  }

  async logout() {
    if (this.closed) return
    try {
      await this.withTimeout(this.run(['LOGOUT']), 'LOGOUT')
    } catch {
      // the server may close first
    }
    this.closed || this.socket?.end?.()
    this.fail(null)
  }
}

// The uids of the untagged "* SEARCH" replies, ascending.
function searchResult(r) {
  const out = []
  for (const u of r.untagged) {
    if (u.type === 'SEARCH') for (const x of u.args) if (typeof x === 'string' && /^\d+$/.test(x)) out.push(Number(x))
  }
  return out.sort((a, b) => a - b)
}

function statusObject(list) {
  const out = {}
  for (let i = 0; i + 1 < (list || []).length; i += 2) out[String(list[i]).toLowerCase()] = Number(list[i + 1])
  return out
}

export { astr, quoted, lit }
