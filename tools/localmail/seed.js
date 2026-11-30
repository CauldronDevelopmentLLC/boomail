// Seeds the local Dovecot with the test fixtures (test/fixtures/mail):
// folders and subscriptions over IMAP, messages with IMAP APPEND (flags from
// flags.json, the Date header as the arrival date), and Sieve scripts over
// ManageSieve. Then it delivers two probe messages over LMTP to a separate
// account to check the global spam rule (deploy/dovecot/sieve/before.d).
//
// The clients here are deliberately tiny and separate from boomail's own
// protocol code, so the seed does not depend on the code under test.

import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../test/fixtures/mail')
const FLAGS = { seen: '\\Seen', answered: '\\Answered', flagged: '\\Flagged', draft: '\\Draft', forwarded: '$Forwarded', mdnSent: '$MDNSent' }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// Every account gets the server's special folders.
const SPECIAL = ['INBOX.Drafts', 'INBOX.Sent', 'INBOX.Trash', 'Spam']
export const PROBE_USER = 'probe@localmail.test'

// A line-based conversation over one socket.
function conversation(socket) {
  let buf = ''
  const waiters = []
  const lines = []
  socket.setEncoding('utf8')
  socket.on('data', d => {
    buf += d
    let i
    while ((i = buf.indexOf('\r\n')) >= 0) {
      lines.push(buf.slice(0, i))
      buf = buf.slice(i + 2)
    }
    while (waiters.length && waiters[0].test()) waiters.shift().done()
  })
  const failAll = e => {
    for (const w of waiters.splice(0)) w.fail(e)
  }
  socket.on('error', failAll)
  socket.on('close', () => failAll(new Error(`connection closed; last lines: ${lines.slice(-3).join(' | ')}`)))
  // Resolves with every line up to and including the first that matches end.
  const until = end => new Promise((resolve, reject) => {
    const w = {
      test: () => lines.some(l => end(l)),
      done: () => {
        const i = lines.findIndex(l => end(l))
        resolve(lines.splice(0, i + 1))
      },
      fail: reject
    }
    if (w.test()) w.done()
    else waiters.push(w)
  })
  return { until, write: x => socket.write(x) }
}

const connect = opts => new Promise((resolve, reject) => {
  const s = net.connect(opts, () => resolve(s))
  s.once('error', reject)
})

const quote = s => `"${String(s).replace(/[\\"]/g, m => '\\' + m)}"`

async function imapSession(port, user, password) {
  const sock = await connect({ host: '127.0.0.1', port })
  const c = conversation(sock)
  await c.until(l => l.startsWith('* OK'))
  let n = 0
  const cmd = async (text, literal) => {
    const tag = `S${++n}`
    if (literal) c.write(Buffer.concat([Buffer.from(`${tag} ${text} {${literal.length}+}\r\n`), literal, Buffer.from('\r\n')]))
    else c.write(`${tag} ${text}\r\n`)
    const out = await c.until(l => l.startsWith(`${tag} `))
    const last = out[out.length - 1]
    if (!last.startsWith(`${tag} OK`)) throw new Error(`${user}: ${text.slice(0, 60)}: ${last}`)
    return out
  }
  await cmd(`LOGIN ${quote(user)} ${quote(password)}`)
  // A command whose text (after the tag) is given as bytes.
  const raw = async bytes => {
    const tag = `S${++n}`
    c.write(Buffer.concat([Buffer.from(`${tag} `), bytes, Buffer.from('\r\n')]))
    const out = await c.until(l => l.startsWith(`${tag} `))
    if (!out[out.length - 1].startsWith(`${tag} OK`)) throw new Error(`${user}: ${out[out.length - 1]}`)
    return out
  }
  return { cmd, raw, close: async () => { await cmd('LOGOUT').catch(() => {}); sock.destroy() } }
}

function internalDate(raw) {
  const m = /^Date:\s*(.+)$/im.exec(raw.toString('latin1').split(/\r?\n\r?\n/)[0])
  const d = m ? new Date(m[1].trim()) : new Date()
  const t = Number.isNaN(d.getTime()) ? new Date() : d
  const p = x => String(x).padStart(2, '0')
  return `${p(t.getUTCDate())}-${MONTHS[t.getUTCMonth()]}-${t.getUTCFullYear()} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())} +0000`
}

async function seedMail({ s, PORTS }, email, password, conf) {
  const dir = path.join(FIXTURES, email)
  const imap = await imapSession(PORTS.imap, email, password)
  try {
    const folders = [...new Set([...(conf.folders || []), ...SPECIAL, ...fs.readdirSync(dir).filter(f => !f.startsWith('_'))])].filter(f => f !== 'INBOX')
    const unsub = new Set(conf.unsubscribed || [])
    for (const f of folders.sort()) {
      await imap.cmd(`CREATE ${quote(f)}`).catch(e => {
        if (!/ALREADYEXISTS/.test(e.message)) throw e
      })
      if (!unsub.has(f)) await imap.cmd(`SUBSCRIBE ${quote(f)}`)
    }
    await imap.cmd('SUBSCRIBE INBOX')
    let count = 0
    for (const f of fs.readdirSync(dir).filter(x => !x.startsWith('_')).sort()) {
      const flagsFile = path.join(dir, f, 'flags.json')
      const flags = fs.existsSync(flagsFile) ? JSON.parse(fs.readFileSync(flagsFile, 'utf8')) : {}
      for (const file of fs.readdirSync(path.join(dir, f)).filter(x => x.endsWith('.eml')).sort()) {
        let raw = fs.readFileSync(path.join(dir, f, file))
        if (!raw.includes('\r\n')) raw = Buffer.from(raw.toString('latin1').replace(/\n/g, '\r\n'), 'latin1')
        const fl = (flags[file] || []).map(x => FLAGS[x]).filter(Boolean)
        await imap.cmd(`APPEND ${quote(f)} (${fl.join(' ')}) ${quote(internalDate(raw))}`, raw)
        count++
      }
    }
    console.log(`seed: ${email}: ${folders.length + 1} folders, ${count} messages`)
  } finally {
    await imap.close()
  }
  // Sieve scripts.
  const sieveDir = path.join(dir, '_sieve')
  if (fs.existsSync(sieveDir)) await seedSieve(PORTS.sieve, email, password, sieveDir, conf.activeScript)
  void s
}

async function sieveSession(port, user, password) {
  const sock = await connect({ host: '127.0.0.1', port })
  const c = conversation(sock)
  const final = l => /^(OK|NO|BYE)\b/.test(l)
  await c.until(final)
  const cmd = async (text, literal) => {
    if (literal) c.write(Buffer.concat([Buffer.from(`${text} {${literal.length}+}\r\n`), literal, Buffer.from('\r\n')]))
    else c.write(`${text}\r\n`)
    const out = await c.until(final)
    if (!out[out.length - 1].startsWith('OK')) throw new Error(`${user}: ${text}: ${out.join(' | ')}`)
    return out
  }
  await cmd(`AUTHENTICATE "PLAIN" ${quote(Buffer.from(`\0${user}\0${password}`).toString('base64'))}`)
  return { cmd, close: async () => { await cmd('LOGOUT').catch(() => {}); sock.destroy() } }
}

async function seedSieve(port, email, password, dir, active) {
  const sv = await sieveSession(port, email, password)
  try {
    const names = []
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.sieve')).sort()) {
      const name = f.replace(/\.sieve$/, '')
      const text = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r?\n/g, '\r\n')
      await sv.cmd(`PUTSCRIPT ${quote(name)}`, Buffer.from(text))
      names.push(name)
    }
    if (active) await sv.cmd(`SETACTIVE ${quote(active)}`)
    console.log(`seed: ${email}: sieve scripts ${names.join(', ')}${active ? `, active ${active}` : ''}`)
  } finally {
    await sv.close()
  }
}

// Delivers raw messages over LMTP.
async function lmtp(socketPath, rcpt, messages) {
  const sock = await connect({ path: socketPath })
  const c = conversation(sock)
  const reply = async () => {
    const out = await c.until(l => /^\d{3} /.test(l))
    return out[out.length - 1]
  }
  const step = async (line, want) => {
    if (line) c.write(line + '\r\n')
    const r = await reply()
    if (!r.startsWith(want)) throw new Error(`LMTP ${line || 'greeting'}: ${r}`)
    return r
  }
  await step(null, '220')
  await step('LHLO localmail', '250')
  for (const raw of messages) {
    await step('MAIL FROM:<sender@localmail.test>', '250')
    await step(`RCPT TO:<${rcpt}>`, '250')
    await step('DATA', '354')
    c.write(raw.replace(/^\./gm, '..').replace(/\r?\n/g, '\r\n') + '\r\n.\r\n')
    await step(null, '250')
  }
  c.write('QUIT\r\n')
  sock.destroy()
}

async function probeSieve({ s, PORTS }, password) {
  const base = 'From: Sender <sender@localmail.test>\nTo: probe@localmail.test\nDate: Sun, 01 Nov 2026 10:00:00 +0000\n'
  await lmtp(path.join(s.sockets, 'dovecot-lmtp'), PROBE_USER, [
    `${base}Subject: Probe ham\nMessage-ID: <ham@localmail.test>\n\nHello.\n`,
    `${base}Subject: Probe spam\nMessage-ID: <spam@localmail.test>\nX-Spam: Yes\n\nBuy now.\n`
  ])
  const imap = await imapSession(PORTS.imap, PROBE_USER, password)
  try {
    const st = async f => /MESSAGES (\d+)/.exec((await imap.cmd(`STATUS ${quote(f)} (MESSAGES)`)).join(' '))?.[1]
    const inbox = await st('INBOX')
    const spam = await st('Spam').catch(() => '0')
    const ok = inbox === '1' && spam === '1'
    console.log(`seed: LMTP + Sieve probe: INBOX ${inbox}, Spam ${spam} -> ${ok ? 'the global spam rule works' : 'UNEXPECTED'}`)
    return ok
  } finally {
    await imap.close()
  }
}

// Bulk test mail: n varied small messages in one folder, with MULTIAPPEND
// (one APPEND command, many LITERAL+ messages) in batches. Every 5th message
// replies to an earlier one, every 7th is read, every 50th is flagged.
export async function bulk({ PORTS }, { user, password, folder, n, batch = 500 }) {
  const imap = await imapSession(PORTS.imap, user, password)
  const names = ['Ann Example', 'Bo Builder', 'Cy Young', 'Dee Diaz', 'Eve Ng', 'Fay Wu', 'Gus Ortiz', 'Hal Brook']
  const words = ['report', 'meeting', 'invoice', 'drawings', 'schedule', 'lunch', 'update', 'review', 'build', 'release']
  const start = Date.UTC(2020, 0, 1)
  try {
    await imap.cmd(`CREATE ${quote(folder)}`).catch(e => {
      if (!/ALREADYEXISTS/.test(e.message)) throw e
    })
    const t0 = Date.now()
    for (let i = 0; i < n; i += batch) {
      const parts = []
      for (let k = i; k < Math.min(n, i + batch); k++) {
        const who = names[k % names.length]
        const date = new Date(start + k * 3600 * 1000 + (k % 13) * 60000)
        const subject = `${k % 5 ? '' : 'Re: '}${words[k % words.length]} ${words[(k * 7) % words.length]} #${Math.floor(k / 5)}`
        const head = [
          `From: ${who} <${who.split(' ')[0].toLowerCase()}@example.com>`, `To: ${user}`, `Subject: ${subject}`,
          `Date: ${date.toUTCString().replace('GMT', '+0000')}`, `Message-ID: <bulk-${k}@localmail.test>`
        ]
        if (k % 5 === 0 && k >= 5) head.push(`In-Reply-To: <bulk-${k - 5}@localmail.test>`, `References: <bulk-${k - 5}@localmail.test>`)
        head.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8')
        const raw = Buffer.from([...head, '', `Message ${k}. ${'Some text for the body. '.repeat(1 + (k % 20))}`, ''].join('\r\n'))
        const flags = [k % 7 === 0 ? '\\Seen' : '', k % 50 === 0 ? '\\Flagged' : ''].filter(Boolean).join(' ')
        const d = date
        const p2 = x => String(x).padStart(2, '0')
        const idate = `${p2(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} +0000`
        parts.push(Buffer.from(` (${flags}) "${idate}" {${raw.length}+}\r\n`), raw)
      }
      await imap.raw(Buffer.concat([Buffer.from(`APPEND ${quote(folder)}`), ...parts]))
      process.stdout.write(`\rseed: ${folder}: ${Math.min(n, i + batch)}/${n}`)
    }
    console.log(` in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  } finally {
    await imap.close()
  }
}

export async function seed(ctx, { users, probePassword }) {
  const config = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'config.json'), 'utf8')).users
  for (const [email, password] of Object.entries(users)) {
    if (config[email]) await seedMail(ctx, email, password, config[email])
  }
  if (probePassword) return probeSieve(ctx, probePassword)
  return true
}
