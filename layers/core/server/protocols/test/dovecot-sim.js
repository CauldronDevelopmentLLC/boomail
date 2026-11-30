// A small scripted IMAP server that answers like Dovecot 2.4, for running the
// shared MailStore suite against the real adapter without a mail server. It
// speaks the wire protocol over fake sockets (sockets.js), so every byte the
// client writes and reads goes through the real tokenizer and client.
//
// It knows only what boomail sends. It is not a general IMAP server.
//
//   const sim = createDovecotSim({ users: { 'test@example.com': 'secret' } })
//   new ImapClient({ connect: sim.connect, user, password })

import { ResponseReader, Parser, str } from '../tokenizer.js'
import { socketPair } from './sockets.js'

const CAPS_PRE = 'IMAP4rev1 SASL-IR LOGIN-REFERRALS ID ENABLE IDLE LITERAL+ AUTH=PLAIN'
export const DOVECOT_CAPS = 'IMAP4rev1 SASL-IR LOGIN-REFERRALS ID ENABLE IDLE SORT SORT=DISPLAY THREAD=REFERENCES THREAD=REFS ' +
  'THREAD=ORDEREDSUBJECT MULTIAPPEND URL-PARTIAL CATENATE UNSELECT CHILDREN NAMESPACE UIDPLUS LIST-EXTENDED I18NLEVEL=1 ' +
  'CONDSTORE QRESYNC ESEARCH ESORT SEARCHRES WITHIN CONTEXT=SEARCH LIST-STATUS BINARY MOVE SNIPPET=FUZZY PREVIEW=FUZZY ' +
  'PREVIEW STATUS=SIZE SAVEDATE LITERAL+ NOTIFY SPECIAL-USE'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

class SimError extends Error {
  constructor(type, text) {
    super(text)
    this.type = type
  }
}
const no = (code, text) => new SimError('NO', code ? `[${code}] ${text}` : text)
const bad = text => new SimError('BAD', text)

// -- message helpers -----------------------------------------------------------

function splitMessage(raw) {
  const i = raw.indexOf('\r\n\r\n')
  return i < 0 ? { head: raw, body: Buffer.alloc(0) } : { head: raw.subarray(0, i + 4), body: raw.subarray(i + 4) }
}

function headers(raw) {
  const text = splitMessage(raw).head.toString('utf8').replace(/\r\n[ \t]+/g, ' ')
  const out = {}
  for (const line of text.split('\r\n')) {
    const m = /^([^:]+):\s*(.*)$/.exec(line)
    if (m) out[m[1].toLowerCase()] ??= m[2]
  }
  return out
}

function addresses(v) {
  if (!v) return []
  return v.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(s => s.trim()).filter(x => x.includes('@')).map(s => {
    const m = /^(.*?)\s*<([^>]+)>$/.exec(s)
    const name = m ? m[1].replace(/^"(.*)"$/, '$1') : ''
    const addr = m ? m[2] : s.replace(/\s*\(.*\)$/, '')
    const [mailbox, host] = addr.split('@')
    return { name, mailbox, host }
  })
}

const baseSubject = s => {
  let x = String(s || '').trim()
  for (;;) {
    const y = x.replace(/^(re|fwd?|fw)\s*(\[\d+\])?\s*:\s*/i, '').trim()
    if (y === x) return x.toLowerCase()
    x = y
  }
}

function q(s) {
  if (s === null || s === undefined) return 'NIL'
  const v = String(s)
  if (/^[\x20-\x7e]*$/.test(v)) return `"${v.replace(/[\\"]/g, m => '\\' + m)}"`
  return `{${Buffer.byteLength(v)}}\r\n${v}`
}

function envelope(m) {
  const h = headers(m.raw)
  const al = v => {
    const list = addresses(v)
    return list.length ? `(${list.map(a => `(${q(a.name || null)} NIL ${q(a.mailbox)} ${q(a.host)})`).join('')})` : 'NIL'
  }
  return `(${q(h.date || null)} ${q(h.subject ?? null)} ${al(h.from)} ${al(h.sender || h.from)} ${al(h['reply-to'] || h.from)} ` +
    `${al(h.to)} ${al(h.cc)} ${al(h.bcc)} ${q(h['in-reply-to'] || null)} ${q(h['message-id'] || null)})`
}

function internalDate(d) {
  const p = n => String(n).padStart(2, '0')
  return `${p(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`
}

function parseDateTime(s) {
  const m = /^\s*(\d{1,2})-(\w{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})$/.exec(s)
  if (!m) return new Date()
  return new Date(`${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4]}:${m[5]}:${m[6]}${m[7].slice(0, 3)}:${m[7].slice(3)}`)
}

// Part n of a multipart message: { mime, body }.
function part(raw, section) {
  const h = headers(raw)
  const bm = /boundary="?([^";]+)"?/i.exec(h['content-type'] || '')
  const n = Number(section)
  if (!bm) {
    if (n !== 1) return null
    return { mime: Buffer.alloc(0), body: splitMessage(raw).body }
  }
  const text = raw.toString('latin1')
  const parts = text.split(`--${bm[1]}`).slice(1, -1)
  const p = parts[n - 1]
  if (p === undefined) return null
  const body = p.replace(/^\r\n/, '').replace(/\r\n$/, '')
  const i = body.indexOf('\r\n\r\n')
  return { mime: Buffer.from(body.slice(0, i + 4), 'latin1'), body: Buffer.from(body.slice(i + 4), 'latin1') }
}

const msgDate = m => {
  const t = Date.parse(headers(m.raw).date || '')
  return Number.isNaN(t) ? m.internalDate.getTime() : t
}

// Days as yyyymmdd numbers, for SINCE, BEFORE, ON and their SENT forms.
const dayNumber = (y, mon, d) => y * 10000 + (mon + 1) * 100 + d

// An IMAP search date ("2-Nov-2026", optionally quoted) to a day number.
function searchDay(tok) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(str(tok) || '')
  const mon = m ? MONTHS.findIndex(x => x.toLowerCase() === m[2].toLowerCase()) : -1
  if (mon < 0) throw bad('Invalid search date parameter')
  return dayNumber(Number(m[3]), mon, Number(m[1]))
}

// The Date header's own day, disregarding time and zone (RFC 3501 SENTON).
// Falls back to the internal date when there is no readable Date header.
function sentDay(m) {
  const d = /(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/.exec(headers(m.raw).date || '')
  const mon = d ? MONTHS.findIndex(x => x.toLowerCase() === d[2].toLowerCase()) : -1
  if (mon >= 0) return dayNumber(Number(d[3]), mon, Number(d[1]))
  return internalDay(m)
}

const internalDay = m => dayNumber(m.internalDate.getUTCFullYear(), m.internalDate.getUTCMonth(), m.internalDate.getUTCDate())

// Every value of a header (all occurrences, unfolded), or [] when it is missing.
function headerValues(raw, name) {
  const text = splitMessage(raw).head.toString('utf8').replace(/\r\n[ \t]+/g, ' ')
  const out = []
  for (const line of text.split('\r\n')) {
    const m = /^([^:]+):\s*(.*)$/.exec(line)
    if (m && m[1].toLowerCase() === name.toLowerCase()) out.push(m[2])
  }
  return out
}

// [1, 2, 3, 7] -> "1:3,7", as Dovecot writes ESEARCH ALL.
function compactSet(list) {
  const n = [...list].sort((a, b) => a - b)
  const out = []
  for (let i = 0; i < n.length; i++) {
    let j = i
    while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++
    out.push(i === j ? String(n[i]) : `${n[i]}:${n[j]}`)
    i = j
  }
  return out.join(',')
}

// -- server --------------------------------------------------------------------

// caps: the capabilities after login (default DOVECOT_CAPS). Without ESEARCH
// the sim refuses SEARCH RETURN, like a server that does not have it.
// commands: when set, every command line the clients send is pushed here.
export function createDovecotSim({ users = { 'test@example.com': 'secret' }, folders = ['INBOX', 'INBOX.Drafts', 'INBOX.Sent', 'INBOX.Trash'], log, caps = DOVECOT_CAPS, commands } = {}) {
  const capSet = new Set(caps.split(' ').map(x => x.toUpperCase()))
  let uidValiditySeed = 1730000000
  const boxes = new Map()
  const sessions = new Set()
  const addBox = name => {
    boxes.set(name, { name, uidValidity: ++uidValiditySeed, uidNext: 1, messages: [], subscribed: true })
  }
  folders.forEach(addBox)

  // Other sessions with the folder open hear about changes. Dovecot tells a
  // busy session after its next command; the sim tells it at once, which a
  // client must handle too (untagged data can come at any time).
  function notify(box, fn, except) {
    for (const s of sessions) if (s !== except && s.selected === box) fn(s)
  }

  function session(sock) {
    const s = { user: null, selected: null, readOnly: false, idling: null, sock }
    sessions.add(s)
    const send = text => sock.write(Buffer.isBuffer(text) ? text : Buffer.from(text + '\r\n', 'utf8'))
    s.send = send
    const reader = new ResponseReader(line => {
      try {
        handle(line)
      } catch (e) {
        log?.(e)
        send(`* BAD internal ${e.message}`)
      }
    })
    sock.on('data', d => reader.push(d))
    sock.on('close', () => sessions.delete(s))
    send(`* OK [CAPABILITY ${CAPS_PRE}] Dovecot ready.`)

    function handle(line) {
      if (s.idling) {
        if (line.toString().toUpperCase() === 'DONE') {
          send(`${s.idling} OK Idle completed (0.001 + 1.000 secs).`)
          s.idling = null
        } else send('* BAD Expected DONE.')
        return
      }
      commands?.push(line.toString('utf8'))
      const p = new Parser(line)
      const tag = p.atom()
      let cmd = p.atom().toUpperCase()
      let uid = false
      if (cmd === 'UID') {
        uid = true
        cmd = p.atom().toUpperCase()
      }
      const args = p.all()
      try {
        const text = run(tag, cmd, args, uid)
        if (text !== null) send(`${tag} OK ${text}`)
      } catch (e) {
        if (!(e instanceof SimError)) throw e
        send(`${tag} ${e.type} ${e.message}`)
      }
    }

    const box = name => {
      const b = boxes.get(name.toUpperCase() === 'INBOX' ? 'INBOX' : name)
      if (!b) throw no('NONEXISTENT', `Mailbox doesn't exist: ${name}`)
      return b
    }
    const need = () => {
      if (!s.user) throw bad('Not logged in.')
    }
    const sel = () => {
      if (!s.selected || !boxes.has(s.selected.name)) throw bad('No mailbox selected.')
      return s.selected
    }
    const seqOf = (b, m) => b.messages.indexOf(m) + 1
    const flagsText = m => `(${[...m.flags].join(' ')})`

    function uidSet(b, set) {
      const max = b.messages.length ? b.messages[b.messages.length - 1].uid : 0
      const out = new Set()
      for (const part of String(set).split(',')) {
        const [a, z] = part.split(':').map(x => (x === '*' ? Math.max(max, 0) : Number(x)))
        const lo = Math.min(a, z ?? a)
        const hi = Math.max(a, z ?? a)
        for (const m of b.messages) if (m.uid >= lo && m.uid <= hi) out.add(m)
        if (part.includes('*') && b.messages.length && !out.size) out.add(b.messages[b.messages.length - 1])
      }
      return [...out]
    }

    // Search criteria to a predicate. Consumes tokens from list.
    function criteria(b, list) {
      const one = () => {
        const t = list.shift()
        if (Array.isArray(t)) {
          const inner = criteria(b, t)
          return inner
        }
        const k = String(t).toUpperCase()
        const has = (field, v) => m => String(headers(m.raw)[field] || '').toLowerCase().includes(String(v).toLowerCase())
        switch (k) {
          case 'ALL': return () => true
          case 'UID': {
            const set = new Set(uidSet(b, list.shift()))
            return m => set.has(m)
          }
          case 'FROM': case 'TO': case 'CC': case 'SUBJECT': return has(k.toLowerCase(), str(list.shift()))
          case 'BODY': {
            const v = str(list.shift()).toLowerCase()
            return m => splitMessage(m.raw).body.toString('utf8').toLowerCase().includes(v)
          }
          case 'TEXT': {
            const v = str(list.shift()).toLowerCase()
            return m => m.raw.toString('utf8').toLowerCase().includes(v)
          }
          case 'OR': {
            const a = one()
            const c = one()
            return m => a(m) || c(m)
          }
          case 'NOT': {
            const a = one()
            return m => !a(m)
          }
          case 'DELETED': return m => m.flags.has('\\Deleted')
          case 'UNSEEN': return m => !m.flags.has('\\Seen')
          case 'SEEN': return m => m.flags.has('\\Seen')
          case 'FLAGGED': return m => m.flags.has('\\Flagged')
          case 'UNFLAGGED': return m => !m.flags.has('\\Flagged')
          case 'SENTSINCE': case 'SENTBEFORE': case 'SENTON':
          case 'SINCE': case 'BEFORE': case 'ON': {
            const day = searchDay(list.shift())
            const of = k.startsWith('SENT') ? sentDay : internalDay
            const op = k.replace(/^SENT/, '')
            if (op === 'SINCE') return m => of(m) >= day
            if (op === 'BEFORE') return m => of(m) < day
            return m => of(m) === day
          }
          case 'HEADER': {
            const name = str(list.shift())
            const v = str(list.shift()).toLowerCase()
            return m => headerValues(m.raw, name).some(x => x.toLowerCase().includes(v))
          }
          default: throw bad(`Unknown search key ${k}`)
        }
      }
      const preds = []
      while (list.length) preds.push(one())
      return m => preds.every(f => f(m))
    }

    function sortKey(m, key) {
      const h = headers(m.raw)
      const first = v => {
        const a = addresses(v)[0]
        return a ? `${a.mailbox}@${a.host}`.toLowerCase() : ''
      }
      const display = v => {
        const a = addresses(v)[0]
        return a ? (a.name || `${a.mailbox}@${a.host}`).toLowerCase() : ''
      }
      switch (key) {
        case 'DATE': return msgDate(m)
        case 'ARRIVAL': return m.internalDate.getTime()
        case 'SIZE': return m.raw.length
        case 'SUBJECT': return baseSubject(h.subject)
        case 'FROM': return first(h.from)
        case 'TO': return first(h.to)
        case 'CC': return first(h.cc)
        case 'DISPLAYFROM': return display(h.from)
        case 'DISPLAYTO': return display(h.to)
        default: throw bad(`Unknown sort key ${key}`)
      }
    }

    function sorted(b, keys, crit) {
      const pred = criteria(b, crit)
      const list = b.messages.filter(pred)
      const specs = []
      for (let i = 0; i < keys.length; i++) {
        let rev = false
        if (String(keys[i]).toUpperCase() === 'REVERSE') {
          rev = true
          i++
        }
        specs.push({ key: String(keys[i]).toUpperCase(), rev })
      }
      return list.map((m, i) => ({ m, i })).sort((x, y) => {
        for (const { key, rev } of specs) {
          const a = sortKey(x.m, key)
          const c = sortKey(y.m, key)
          const d = a < c ? -1 : a > c ? 1 : 0
          if (d) return rev ? -d : d
        }
        return x.i - y.i
      }).map(x => x.m)
    }

    function threads(b, crit) {
      const list = b.messages.filter(criteria(b, crit))
      const byId = new Map(list.map(m => [headers(m.raw)['message-id'], m]))
      const kids = new Map(list.map(m => [m, []]))
      const roots = []
      for (const m of list) {
        const h = headers(m.raw)
        const refs = `${h.references || ''} ${h['in-reply-to'] || ''}`.match(/<[^>]+>/g) || []
        const parent = refs.reverse().map(r => byId.get(r)).find(x => x && x !== m)
        if (parent) kids.get(parent).push(m)
        else roots.push(m)
      }
      const byDate = (a, c) => msgDate(a) - msgDate(c)
      const ser = m => {
        const ch = kids.get(m).sort(byDate)
        if (!ch.length) return String(m.uid)
        if (ch.length === 1) return `${m.uid} ${ser(ch[0])}`
        return `${m.uid} ${ch.map(c => `(${ser(c)})`).join('')}`
      }
      return roots.sort(byDate).map(r => `(${ser(r)})`).join('')
    }

    function fetchItem(b, m, item) {
      const k = String(item).toUpperCase()
      if (k === 'UID') return `UID ${m.uid}`
      if (k === 'FLAGS') return `FLAGS ${flagsText(m)}`
      if (k === 'RFC822.SIZE') return `RFC822.SIZE ${m.raw.length}`
      if (k === 'INTERNALDATE') return `INTERNALDATE "${internalDate(m.internalDate)}"`
      if (k === 'ENVELOPE') return `ENVELOPE ${envelope(m)}`
      const sec = /^BODY(?:\.PEEK)?\[(.*)\]$/i.exec(String(item))
      if (sec) {
        const name = sec[1].toUpperCase()
        let data
        if (name === '') data = m.raw
        else if (name === 'HEADER') data = splitMessage(m.raw).head
        else if (name.startsWith('HEADER.FIELDS')) {
          const want = (/\((.*)\)/.exec(name)?.[1] || '').split(' ').map(x => x.toLowerCase())
          const lines = splitMessage(m.raw).head.toString('utf8').replace(/\r\n(?=[ \t])/g, '\0').split('\r\n')
          data = Buffer.from(lines.filter(l => want.includes(l.split(':')[0].toLowerCase())).map(l => l.replace(/\0/g, '\r\n')).join('\r\n') + '\r\n\r\n')
        } else {
          const pm = /^(\d+)(\.MIME)?$/.exec(name)
          const pt = pm && part(m.raw, pm[1])
          data = pt ? (pm[2] ? pt.mime : pt.body) : Buffer.alloc(0)
        }
        if (!/PEEK/i.test(String(item)) && !s.readOnly) m.flags.add('\\Seen')
        return Buffer.concat([Buffer.from(`BODY[${sec[1]}] {${data.length}}\r\n`), data])
      }
      throw bad(`Unknown fetch item ${item}`)
    }

    function expungeMessages(b, list) {
      for (const m of list) {
        const seq = seqOf(b, m)
        if (s.selected === b) send(`* ${seq} EXPUNGE`)
        notify(b, o => o.send(`* ${seq} EXPUNGE`), s)
        b.messages.splice(seq - 1, 1)
      }
    }

    function copyTo(b, list, target) {
      const t = boxes.get(target)
      if (!t) throw no('TRYCREATE', `Mailbox doesn't exist: ${target}`)
      const from = []
      const to = []
      for (const m of list) {
        const n = { uid: t.uidNext++, flags: new Set(m.flags), raw: m.raw, internalDate: m.internalDate }
        t.messages.push(n)
        if (s.selected === t) send(`* ${t.messages.length} EXISTS`)
        from.push(m.uid)
        to.push(n.uid)
        notify(t, o => o.send(`* ${t.messages.length} EXISTS`))
      }
      return `COPYUID ${t.uidValidity} ${from.join(',')} ${to.join(',')}`
    }

    function listMatch(pattern) {
      const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/%/g, '[^.]*') + '$', 'i')
      return [...boxes.keys()].filter(n => re.test(n)).sort()
    }

    function statusText(b, items) {
      const v = {
        MESSAGES: b.messages.length,
        UNSEEN: b.messages.filter(m => !m.flags.has('\\Seen')).length,
        SIZE: b.messages.reduce((a, m) => a + m.raw.length, 0),
        UIDVALIDITY: b.uidValidity,
        UIDNEXT: b.uidNext,
        RECENT: 0
      }
      return `(${items.map(i => `${String(i).toUpperCase()} ${v[String(i).toUpperCase()]}`).join(' ')})`
    }

    function run(tag, cmd, a, uid) {
      if (cmd !== 'LOGIN' && cmd !== 'CAPABILITY' && cmd !== 'LOGOUT') need()
      switch (cmd) {
        case 'CAPABILITY':
          send(`* CAPABILITY ${s.user ? caps : CAPS_PRE}`)
          return 'Capability completed.'
        case 'LOGIN': {
          const [u, pw] = a.map(str)
          if (users[u] === undefined || users[u] !== pw) throw no('AUTHENTICATIONFAILED', 'Authentication failed.')
          s.user = u
          return `[CAPABILITY ${caps}] Logged in`
        }
        case 'LOGOUT':
          send('* BYE Logging out')
          send(`${tag} OK Logout completed (0.001 + 0.000 secs).`)
          sock.end()
          return null
        case 'NOOP':
          return 'NOOP completed.'
        case 'NAMESPACE':
          send('* NAMESPACE (("INBOX." ".")) NIL NIL')
          return 'Namespace completed.'
        case 'LIST': {
          const pattern = str(a[1])
          const ret = a.findIndex(x => String(x).toUpperCase() === 'RETURN')
          const opts = ret >= 0 ? a[ret + 1] : []
          const si = opts.findIndex(x => String(x).toUpperCase() === 'STATUS')
          const items = si >= 0 ? opts[si + 1] : null
          for (const name of listMatch(pattern)) {
            const b = boxes.get(name)
            const children = [...boxes.keys()].some(k => k.startsWith(name + '.'))
            const flags = [children ? '\\HasChildren' : '\\HasNoChildren']
            if (b.subscribed) flags.push('\\Subscribed')
            send(`* LIST (${flags.join(' ')}) "." ${q(name)}`)
            if (items) send(`* STATUS ${q(name)} ${statusText(b, items)}`)
          }
          return 'List completed (0.001 + 0.000 secs).'
        }
        case 'STATUS': {
          const b = box(str(a[0]))
          send(`* STATUS ${q(b.name)} ${statusText(b, a[1])}`)
          return 'Status completed.'
        }
        case 'CREATE': {
          const name = str(a[0])
          if (boxes.has(name)) throw no('ALREADYEXISTS', 'Mailbox already exists')
          addBox(name)
          boxes.get(name).subscribed = false
          return 'Create completed.'
        }
        case 'DELETE': {
          const b = box(str(a[0]))
          if ([...boxes.keys()].some(k => k.startsWith(b.name + '.'))) throw no(null, 'Mailbox has children, delete them first')
          boxes.delete(b.name)
          return 'Delete completed.'
        }
        case 'RENAME': {
          const from = box(str(a[0]))
          const to = str(a[1])
          if (boxes.has(to)) throw no('ALREADYEXISTS', 'Target mailbox already exists')
          for (const k of [...boxes.keys()]) {
            if (k === from.name || k.startsWith(from.name + '.')) {
              const b = boxes.get(k)
              boxes.delete(k)
              b.name = to + k.slice(from.name.length)
              boxes.set(b.name, b)
            }
          }
          return 'Rename completed.'
        }
        case 'SUBSCRIBE':
        case 'UNSUBSCRIBE': {
          const b = boxes.get(str(a[0]))
          if (b) b.subscribed = cmd === 'SUBSCRIBE'
          return `${cmd[0] + cmd.slice(1).toLowerCase()} completed.`
        }
        case 'SELECT':
        case 'EXAMINE': {
          s.selected = null
          const b = box(str(a[0]))
          s.selected = b
          s.readOnly = cmd === 'EXAMINE'
          send('* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft $Forwarded $MDNSent)')
          send('* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft $Forwarded $MDNSent \\*)] Flags permitted.')
          send(`* ${b.messages.length} EXISTS`)
          send('* 0 RECENT')
          send(`* OK [UIDVALIDITY ${b.uidValidity}] UIDs valid`)
          send(`* OK [UIDNEXT ${b.uidNext}] Predicted next UID`)
          return `[${s.readOnly ? 'READ-ONLY' : 'READ-WRITE'}] ${cmd === 'SELECT' ? 'Select' : 'Examine'} completed (0.001 + 0.000 secs).`
        }
        case 'UNSELECT':
        case 'CLOSE':
          sel()
          s.selected = null
          return `${cmd} completed.`
        case 'SORT': {
          const b = sel()
          const list = sorted(b, a[0], a.slice(2))
          send(`* SORT${list.map(m => ' ' + (uid ? m.uid : seqOf(b, m))).join('')}`)
          return 'Sort completed (0.001 + 0.000 secs).'
        }
        case 'THREAD': {
          const b = sel()
          send(`* THREAD ${threads(b, a.slice(2))}`)
          return 'Thread completed.'
        }
        case 'SEARCH': {
          const b = sel()
          let rest = a
          let ret = null
          if (String(rest[0]).toUpperCase() === 'RETURN') {
            if (!capSet.has('ESEARCH')) throw bad('Error in IMAP command SEARCH: Unknown argument RETURN')
            ret = (rest[1] || []).map(x => String(x).toUpperCase())
            if (!ret.length) ret = ['ALL']
            rest = rest.slice(2)
          }
          if (String(rest[0]).toUpperCase() === 'CHARSET') rest = rest.slice(2)
          const found = b.messages.filter(criteria(b, [...rest])).map(m => (uid ? m.uid : seqOf(b, m)))
          if (ret) {
            let out = `* ESEARCH (TAG "${tag}")${uid ? ' UID' : ''}`
            if (ret.includes('MIN') && found.length) out += ` MIN ${Math.min(...found)}`
            if (ret.includes('MAX') && found.length) out += ` MAX ${Math.max(...found)}`
            if (ret.includes('ALL') && found.length) out += ` ALL ${compactSet(found)}`
            if (ret.includes('COUNT')) out += ` COUNT ${found.length}`
            send(out)
          } else send(`* SEARCH${found.map(x => ' ' + x).join('')}`)
          return 'Search completed (0.001 + 0.000 secs).'
        }
        case 'FETCH': {
          const b = sel()
          const items = Array.isArray(a[1]) ? a[1] : [a[1]]
          for (const m of uidSet(b, a[0])) {
            const parts = (uid && !items.some(i => String(i).toUpperCase() === 'UID') ? ['UID', ...items] : items).map(i => fetchItem(b, m, i))
            const chunks = [Buffer.from(`* ${seqOf(b, m)} FETCH (`)]
            parts.forEach((p, i) => chunks.push(Buffer.from(i ? ' ' : ''), Buffer.isBuffer(p) ? p : Buffer.from(p)))
            chunks.push(Buffer.from(')\r\n'))
            send(Buffer.concat(chunks))
          }
          return 'Fetch completed (0.001 + 0.000 secs).'
        }
        case 'STORE': {
          const b = sel()
          const op = String(a[1]).toUpperCase()
          const flags = (Array.isArray(a[2]) ? a[2] : [a[2]]).map(String)
          for (const m of uidSet(b, a[0])) {
            if (op.startsWith('+')) flags.forEach(f => m.flags.add(f))
            else if (op.startsWith('-')) flags.forEach(f => m.flags.delete(f))
            else m.flags = new Set(flags)
            if (!op.endsWith('.SILENT')) send(`* ${seqOf(b, m)} FETCH (UID ${m.uid} FLAGS ${flagsText(m)})`)
            notify(b, o => o.send(`* ${seqOf(b, m)} FETCH (FLAGS ${flagsText(m)})`), s)
          }
          return 'Store completed.'
        }
        case 'COPY': {
          const b = sel()
          return `[${copyTo(b, uidSet(b, a[0]), str(a[1]))}] Copy completed.`
        }
        case 'MOVE': {
          const b = sel()
          const list = uidSet(b, a[0])
          send(`* OK [${copyTo(b, list, str(a[1]))}] Moved UIDs.`)
          expungeMessages(b, list)
          return 'Move completed.'
        }
        case 'EXPUNGE': {
          const b = sel()
          const list = (uid ? uidSet(b, a[0]) : b.messages).filter(m => m.flags.has('\\Deleted'))
          expungeMessages(b, list)
          return 'Expunge completed.'
        }
        case 'APPEND': {
          const name = str(a[0])
          const b = boxes.get(name.toUpperCase() === 'INBOX' ? 'INBOX' : name)
          if (!b) throw no('TRYCREATE', `Mailbox doesn't exist: ${name}`)
          let i = 1
          const flags = Array.isArray(a[i]) ? a[i++].map(String) : []
          const date = typeof a[i] === 'string' ? parseDateTime(a[i++]) : new Date()
          const raw = Buffer.from(a[i])
          const m = { uid: b.uidNext++, flags: new Set(flags), raw, internalDate: date }
          b.messages.push(m)
          // Like Dovecot: the session that has the folder open hears it too.
          if (s.selected === b) send(`* ${b.messages.length} EXISTS`)
          notify(b, o => o.send(`* ${b.messages.length} EXISTS`), s)
          return `[APPENDUID ${b.uidValidity} ${m.uid}] Append completed.`
        }
        case 'IDLE':
          s.idling = tag
          send('+ idling')
          return null
        default:
          throw bad(`Unknown command ${cmd}`)
      }
    }
  }

  return {
    boxes,
    sessions,
    // Puts messages in a folder (created when missing): [{ raw, flags?, date? }]
    seed(name, messages) {
      if (!boxes.has(name)) addBox(name)
      const b = boxes.get(name)
      for (const m of messages) {
        b.messages.push({ uid: b.uidNext++, flags: new Set(m.flags || []), raw: Buffer.from(m.raw), internalDate: m.date || new Date('2026-11-01T00:00:00Z') })
      }
    },
    connect: () => {
      const [client, server] = socketPair()
      session(server)
      return client
    },
    // Drops every connection, like a server restart.
    dropAll() {
      for (const s of sessions) s.send('* BYE Server shutting down.')
      for (const s of [...sessions]) s.sock?.destroy()
    }
  }
}
