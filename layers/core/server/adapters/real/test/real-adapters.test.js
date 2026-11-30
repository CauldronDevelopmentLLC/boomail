// More tests for the real adapters on the scripted servers: folder roles and
// order, summaries of the fixture mail, login errors, IDLE reconnects, and
// built messages that go through SMTP and IMAP and parse back with postal-mime.

import { describe, it, expect, afterEach } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import PostalMime from 'postal-mime'
import { createMailStore, createSubmitter, createSieveStore } from '../index.js'
import { Watcher, flattenThreads, filterCriteria } from '../mail-store.js'
import { buildMessage, buildReadReceipt } from '../../../protocols/mime.js'
import { createDovecotSim } from '../../../protocols/test/dovecot-sim.js'
import { createPostfixSim } from '../../../protocols/test/postfix-sim.js'
import { createSieveSim } from '../../../protocols/test/sieve-sim.js'
import { replay, S, C, CLOSE } from '../../../protocols/test/sockets.js'

const user = 'jo@example.com'
const password = 'boo'
const fixtures = fileURLToPath(new URL('../../../../../../test/fixtures/mail/jo@example.com/', import.meta.url))

function fixtureFolder(name) {
  const dir = fixtures + name
  const flags = JSON.parse(readFileSync(`${dir}/flags.json`, 'utf8'))
  const map = { seen: '\\Seen', answered: '\\Answered', flagged: '\\Flagged', draft: '\\Draft', forwarded: '$Forwarded', mdnSent: '$MDNSent' }
  return readdirSync(dir).filter(f => f.endsWith('.eml')).sort().map(f => ({
    file: f,
    raw: readFileSync(`${dir}/${f}`),
    flags: (flags[f] || []).map(x => map[x])
  }))
}

let open = []
afterEach(async () => {
  await Promise.all(open.map(x => x.close()))
  open = []
})

async function setup({ folders = ['INBOX', 'INBOX.Drafts', 'INBOX.Sent', 'INBOX.Trash', 'Spam', 'INBOX.Lists', 'INBOX.Lists.FSB', 'INBOX.Biz', 'INBOX.Archive.2025'] } = {}) {
  const sim = createDovecotSim({ users: { [user]: password }, folders })
  const config = { imap: { connect: sim.connect, timeout: 3000 } }
  const store = await createMailStore({ user, password, config })
  open.push(store)
  return { sim, store, config }
}

describe('real MailStore', () => {
  it('rejects a wrong password and a server without the needed capabilities', async () => {
    const sim = createDovecotSim({ users: { [user]: password } })
    await expect(createMailStore({ user, password: 'nope', config: { imap: { connect: sim.connect } } })).rejects.toMatchObject({ code: 'AUTH_FAILED' })
    const old = () => replay([
      S('* OK [CAPABILITY IMAP4rev1 LITERAL+] Old server ready.'),
      C(`A1 LOGIN ${user} boo`),
      S('A1 OK [CAPABILITY IMAP4rev1 LITERAL+ IDLE] Logged in')
    ])
    await expect(createMailStore({ user, password, config: { imap: { connect: old } } })).rejects.toMatchObject({ code: 'SERVER_CAPABILITY' })
  })

  it('logs out an idle connection and logs in again on the next request', async () => {
    const sim = createDovecotSim({ users: { [user]: password } })
    const store = await createMailStore({ user, password, config: { imap: { connect: sim.connect, idleClose: 30 } } })
    open.push(store)
    await store.status('INBOX')
    expect(sim.sessions.size).toBe(1)
    await new Promise(r => setTimeout(r, 80))
    expect(sim.sessions.size).toBe(0)
    expect((await store.status('INBOX')).total).toBe(0)
    expect(sim.sessions.size).toBe(1)
  })

  it('reports a connection limit at login as MAIL_SERVER, not a wrong password', async () => {
    const full = () => replay([
      S('* OK [CAPABILITY IMAP4rev1 LITERAL+] Dovecot ready.'),
      C(`A1 LOGIN ${user} boo`),
      S('A1 NO [LIMIT] Maximum number of connections from user+IP exceeded (mail_max_userip_connections=10)')
    ])
    await expect(createMailStore({ user, password, config: { imap: { connect: full } } }))
      .rejects.toMatchObject({ code: 'MAIL_SERVER', message: expect.stringContaining('Maximum number of connections') })
  })

  it('caches the list order until the folder changes', async () => {
    const sim = createDovecotSim({ users: { [user]: password } })
    const log = []
    const store = await createMailStore({ user, password, config: { imap: { connect: sim.connect, trace: m => log.push(m) } } })
    open.push(store)
    const other = await createMailStore({ user, password, config: { imap: { connect: sim.connect } } })
    open.push(other)
    const raw = n => new TextEncoder().encode(`Subject: m${n}\r\nDate: Sun, 0${n} Nov 2026 10:00:00 +0000\r\n\r\nx\r\n`)
    for (let n = 1; n <= 5; n++) await store.appendMessage('INBOX', raw(n), {})
    const sorts = () => log.filter(l => / UID (SORT|THREAD) /.test(l)).length
    const opts = { sort: 'date', dir: 'desc', size: 2 }
    const p1 = await store.listMessages('INBOX', { ...opts, page: 1 })
    const p2 = await store.listMessages('INBOX', { ...opts, page: 2 })
    expect(sorts()).toBe(1)
    expect([...p1.messages, ...p2.messages].map(m => m.subject)).toEqual(['m5', 'm4', 'm3', 'm2'])
    // Thread mode adds one THREAD and reuses the cached SORT for its roots.
    await store.listMessages('INBOX', { ...opts, page: 1, thread: true })
    await store.listMessages('INBOX', { ...opts, page: 2, thread: true })
    expect(sorts()).toBe(2)
    // New mail from another connection invalidates it.
    await other.appendMessage('INBOX', raw(6), {})
    expect((await store.listMessages('INBOX', { ...opts, page: 1 })).messages[0].subject).toBe('m6')
    expect(sorts()).toBe(3)
    // So does a change through this store, and flags are always fresh.
    await store.setFlags('INBOX', [p1.messages[0].uid], { add: ['seen'] })
    expect((await store.listMessages('INBOX', { ...opts, page: 1 })).messages[1].flags.seen).toBe(true)
    expect(sorts()).toBe(3)
    await store.deleteMessages('INBOX', [p1.messages[0].uid])
    const after = await store.listMessages('INBOX', { ...opts, page: 1 })
    expect(after.total).toBe(5)
    expect(after.messages.map(m => m.subject)).toEqual(['m6', 'm4'])
    expect(sorts()).toBe(4)
  })

  it('sends the quick filter to the server as SORT criteria and caches it apart', async () => {
    expect(filterCriteria('')).toEqual(['ALL'])
    expect(filterCriteria('  ').toString()).toBe('ALL')
    const c = filterCriteria(' pears ')
    expect(c.slice(0, 3)).toEqual(['OR', 'OR', 'SUBJECT'])
    expect([c[3].v, c[4], c[6]]).toEqual(['pears', 'FROM', 'TO'])
    const sim = createDovecotSim({ users: { [user]: password } })
    const log = []
    const store = await createMailStore({ user, password, config: { imap: { connect: sim.connect, trace: m => log.push(m) } } })
    open.push(store)
    const raw = n => new TextEncoder().encode(`Subject: ${n % 2 ? 'odd' : 'even'} ${n}\r\nDate: Sun, 0${n} Nov 2026 10:00:00 +0000\r\n\r\nx\r\n`)
    for (let n = 1; n <= 7; n++) await store.appendMessage('INBOX', raw(n), {})
    const sorts = () => log.filter(l => / UID SORT /.test(l))
    const opts = { sort: 'date', dir: 'desc', size: 2 }
    await store.listMessages('INBOX', { ...opts, page: 1 })
    const p1 = await store.listMessages('INBOX', { ...opts, page: 1, q: 'ODD' })
    const p2 = await store.listMessages('INBOX', { ...opts, page: 2, q: 'ODD' })
    expect(p1.total).toBe(4)
    expect([...p1.messages, ...p2.messages].map(m => m.subject)).toEqual(['odd 7', 'odd 5', 'odd 3', 'odd 1'])
    expect(sorts()).toHaveLength(2)
    expect(sorts()[1]).toMatch(/UID SORT \(REVERSE DATE\) UTF-8 OR OR SUBJECT "ODD" FROM "ODD" TO "ODD"/)
    // Many filters in a row do not push out the plain order.
    for (const q of ['a', 'b', 'c', 'd', 'e', 'f']) await store.listMessages('INBOX', { ...opts, page: 1, q })
    expect(sorts()).toHaveLength(8)
    await store.listMessages('INBOX', { ...opts, page: 2 })
    expect(sorts()).toHaveLength(8)
  })

  it('lists special folders first, then the rest with parents before children', async () => {
    const { store } = await setup()
    const r = await store.listFolders({})
    expect(r.delimiter).toBe('.')
    expect(r.folders.map(f => [f.path, f.role])).toEqual([
      ['INBOX', 'inbox'], ['INBOX.Drafts', 'drafts'], ['INBOX.Sent', 'sent'], ['INBOX.Trash', 'trash'], ['Spam', 'spam'],
      ['INBOX.Archive.2025', null], ['INBOX.Biz', null], ['INBOX.Lists', null], ['INBOX.Lists.FSB', null]
    ])
    expect(r.folders.find(f => f.path === 'INBOX.Lists.FSB')).toMatchObject({ name: 'FSB', parent: 'INBOX.Lists', level: 2 })
    expect(r.folders.find(f => f.path === 'INBOX').size).toBeUndefined()
  })

  it('takes special folder paths from config', async () => {
    const sim = createDovecotSim({ users: { [user]: password }, folders: ['INBOX', 'Sent', 'Trash', 'Junk'] })
    const store = await createMailStore({
      user, password, config: { imap: { connect: sim.connect }, folders: { sent: 'Sent', trash: 'Trash', spam: 'Junk', drafts: null } }
    })
    open.push(store)
    const r = await store.listFolders({})
    expect(r.folders.map(f => f.role)).toEqual(['inbox', 'sent', 'trash', 'spam'])
  })

  it('handles names outside ASCII', async () => {
    const { sim, store } = await setup()
    await store.createFolder('INBOX.Grüße')
    expect(sim.boxes.has('INBOX.Gr&APwA3w-e')).toBe(true)
    const f = (await store.listFolders({})).folders.find(x => x.path === 'INBOX.Grüße')
    expect(f).toMatchObject({ name: 'Grüße', subscribed: true })
    await store.renameFolder('INBOX.Grüße', 'INBOX.日本')
    await store.deleteFolder('INBOX.日本')
    expect([...sim.boxes.keys()].some(k => k.includes('&'))).toBe(false)
  })

  it('deletes a folder with its children', async () => {
    const { sim, store } = await setup()
    await store.deleteFolder('INBOX.Lists')
    expect([...sim.boxes.keys()].filter(k => k.startsWith('INBOX.Lists'))).toEqual([])
    await expect(store.deleteFolder('INBOX.Lists')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('reads list rows and summaries for the fixture mail', async () => {
    const { sim, store } = await setup()
    const mail = fixtureFolder('INBOX')
    sim.seed('INBOX', mail)
    const page = await store.listMessages('INBOX', { sort: 'date', dir: 'desc', page: 1, size: 100 })
    expect(page.total).toBe(mail.length)
    const bySubject = Object.fromEntries(page.messages.map(m => [m.subject, m]))
    // The "+" marker: only multipart/mixed (not alternative or related).
    expect(bySubject['Invoice and logs'].attachment).toBe(true)
    expect(bySubject['Recipe: chili'].attachment).toBe(false)
    expect(bySubject['Photo from the garden'].attachment).toBe(false)
    expect(page.messages.filter(m => m.attachment).length).toBe(2) // 004 attachments, 017 forward
    expect((await store.summaries('INBOX', [bySubject['Invoice and logs'].uid])).messages[0].attachment).toBe(true)
    const utf8 = page.messages.find(m => m.from[0]?.address === 'zoe@example.de')
    expect(utf8.subject).toBe('Grüße aus München 🍺— 日本語の件名')
    expect(utf8.from[0].name).toBe('Zoë Müller')
    expect(utf8.to[0].name).toBe('山田 太郎')
    const commas = bySubject['Re: Re: Fwd: [proj] Kickoff notes']
    expect(commas.from).toEqual([{ name: 'Example, Ann', address: 'ann@example.com' }])
    expect(commas.to[1]).toEqual({ name: "O'Neil, Pat", address: 'pat@example.com' })
    const noDate = page.messages.find(m => m.from[0]?.address === 'jose@example.com')
    expect(noDate.subject).toBe('Señal débil — no date header')
    expect(noDate.from[0].name).toBe('José Pérez')
    expect(noDate.date).toBe('2026-11-01T00:00:00.000Z') // INTERNALDATE when Date is missing
    const uids = page.messages.map(m => m.uid)
    const want = [uids[3], uids[0], 99999, uids[1]]
    const s = await store.summaries('INBOX', want)
    expect(s.uidValidity).toBe(page.uidValidity)
    expect(s.messages.map(m => m.uid)).toEqual([uids[3], uids[0], uids[1]])
    expect(s.messages[1]).toEqual(page.messages[0])
  })

  it('threads the fixture mail and sorts roots', async () => {
    const { sim, store } = await setup()
    sim.seed('INBOX', fixtureFolder('INBOX'))
    const r = await store.listMessages('INBOX', { sort: 'date', dir: 'desc', page: 1, size: 100, thread: true })
    expect(r.total).toBe(20)
    expect(r.messages.some(m => m.depth > 0)).toBe(true)
    for (let i = 1; i < r.messages.length; i++) expect(r.messages[i].depth).toBeLessThanOrEqual(r.messages[i - 1].depth + 1)
  })

  it('fetches a fixture message that postal-mime reads', async () => {
    const { sim, store } = await setup()
    const mail = fixtureFolder('INBOX')
    sim.seed('INBOX', mail)
    const i = mail.findIndex(m => m.file === '004-attachments.eml')
    const m = await store.fetchMessage('INBOX', i + 1)
    expect(Buffer.from(m.raw).equals(mail[i].raw)).toBe(true)
    const p = await PostalMime.parse(m.raw)
    expect(p.attachments.length).toBeGreaterThan(0)
  })
})

describe('real MailStore on a transcript', () => {
  it('expunges exactly the given uids', async () => {
    let sock
    const script = [
      S('* OK [CAPABILITY IMAP4rev1 LITERAL+] Dovecot ready.'),
      C(`A1 LOGIN ${user} boo`),
      S('A1 OK [CAPABILITY IMAP4rev1 LITERAL+ UIDPLUS MOVE SORT THREAD=REFERENCES ESEARCH IDLE SPECIAL-USE STATUS=SIZE UNSELECT] Logged in'),
      C('A2 SELECT INBOX.Drafts'),
      S('* 3 EXISTS'), S('* OK [UIDVALIDITY 1730000005] UIDs valid'), S('* OK [UIDNEXT 10] Predicted next UID'),
      S('A2 OK [READ-WRITE] Select completed.'),
      C('A3 UID STORE 4,9 +FLAGS.SILENT (\\Deleted)'),
      S('A3 OK Store completed.'),
      C('A4 UID EXPUNGE 4,9'),
      S('* 3 EXPUNGE'), S('* 1 EXPUNGE'),
      S('A4 OK Expunge completed.'),
      C('A5 SELECT INBOX.Nope'),
      S('A5 NO [NONEXISTENT] Mailbox doesn\'t exist: INBOX.Nope'),
      C('A6 LOGOUT'), S('* BYE Logging out'), S('A6 OK Logout completed.'), CLOSE
    ]
    const store = await createMailStore({ user, password, config: { imap: { connect: () => (sock = replay(script)) } } })
    expect(await store.expungeMessages('INBOX.Drafts', [9, 4])).toBe(null)
    await expect(store.expungeMessages('INBOX.Nope', [1])).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await store.close()
    await store.close()
    expect(sock.state.errors).toEqual([])
    expect(sock.state.done).toBe(true)
  })
})

describe('flattenThreads', () => {
  it('orders roots by rank and handles missing roots', () => {
    const trees = [
      { uid: 1, children: [{ uid: 2, children: [] }, { uid: 3, children: [{ uid: 4, children: [] }] }] },
      { uid: null, children: [{ uid: 5, children: [] }, { uid: 6, children: [] }] },
      { uid: 7, children: [] }
    ]
    const rank = new Map([[7, 0], [6, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]])
    expect(flattenThreads(trees, rank)).toEqual([
      { uid: 7, depth: 0 }, { uid: 5, depth: 0 }, { uid: 6, depth: 0 },
      { uid: 1, depth: 0 }, { uid: 2, depth: 1 }, { uid: 3, depth: 1 }, { uid: 4, depth: 2 }
    ])
  })
})

describe('watch', () => {
  it('reports new, flag and expunge events and reconnects after a drop', async () => {
    const { sim, store, config } = await setup()
    const other = await createMailStore({ user, password, config })
    open.push(other)
    const events = []
    const w = await store.watch('INBOX', e => events.push(e))
    const until = async f => {
      for (let i = 0; i < 200 && !f(); i++) await new Promise(r => setTimeout(r, 5))
      expect(f()).toBe(true)
    }
    const raw = new TextEncoder().encode('Subject: x\r\n\r\nx\r\n')
    const a = await other.appendMessage('INBOX', raw, {})
    await until(() => events.some(e => e.type === 'new' && e.uids.includes(a.uid)))
    await other.setFlags('INBOX', [a.uid], { add: ['seen'] })
    await until(() => events.some(e => e.type === 'flags' && e.uids.includes(a.uid)))
    await other.deleteMessages('INBOX', [a.uid])
    await until(() => events.some(e => e.type === 'expunged' && e.uids.includes(a.uid)))

    // The server drops the IDLE connection. Mail that arrives meanwhile is
    // reported after the reconnect.
    for (const s of [...sim.sessions]) if (s.idling) s.sock.destroy()
    const b = await other.appendMessage('INBOX', raw, {})
    await until(() => events.some(e => e.type === 'new' && e.uids.includes(b.uid)))
    await w.stop()
    await w.stop()
    expect([...sim.sessions].some(s => s.idling)).toBe(false)
  })

  it('re-issues IDLE on a timer', async () => {
    const { store } = await setup()
    const w = new Watcher(store, 'INBOX', () => {}, { refresh: 20 })
    await w.start()
    let idles = 0
    w.imap.on('untagged', () => {})
    const orig = w.imap.idle.bind(w.imap)
    w.imap.idle = () => {
      idles++
      return orig()
    }
    await new Promise(r => setTimeout(r, 120))
    await w.stop()
    expect(idles).toBeGreaterThanOrEqual(2)
  })

  it('fails with NOT_FOUND for a missing folder', async () => {
    const { store } = await setup()
    await expect(store.watch('INBOX.Nope', () => {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('built messages through the real adapters', () => {
  it('sends with SMTP and stores with IMAP, and postal-mime reads both', async () => {
    const { store } = await setup()
    const postfix = createPostfixSim({ users: { [user]: password }, owns: { [user]: [user, 'joe@example.com'] } })
    // A submission service that needs STARTTLS (port 587 style).
    const sub = await createSubmitter({ user, password, config: { smtp: { starttls: true, connect: postfix.connect, upgrade: postfix.upgrade } } })
    open.push(sub)
    const { raw, messageId, envelope } = await buildMessage({
      from: { name: 'Jo Example', address: 'joe@example.com' }, to: ['Ann <ann@example.com>'], bcc: ['b@example.com'],
      subject: 'Grüße', text: '.leading dot\nzweite Zeile äöü\n',
      attachments: [{ filename: 'nötig.txt', contentType: 'text/plain', data: new TextEncoder().encode('x'.repeat(1000)) }]
    })
    const r = await sub.send({ from: 'Jo Example <joe@example.com>', to: envelope.to, raw })
    expect(r.accepted).toEqual(['ann@example.com', 'b@example.com'])
    expect(postfix.sent[0].from).toBe('joe@example.com')
    expect(Buffer.from(postfix.sent[0].raw).equals(Buffer.from(raw))).toBe(true)
    const p = await PostalMime.parse(postfix.sent[0].raw)
    expect(p.subject).toBe('Grüße')
    expect(p.text).toBe('.leading dot\nzweite Zeile äöü\n')
    expect(p.attachments[0].filename).toBe('nötig.txt')

    await expect(sub.send({ from: 'someone@else.example', to: ['ann@example.com'], raw })).rejects.toMatchObject({ code: 'SENDER_REFUSED' })

    const saved = await store.appendMessage('INBOX.Sent', raw, { flags: ['seen'] })
    const back = await store.fetchMessage('INBOX.Sent', saved.uid)
    expect(back.flags).toEqual(['seen'])
    const q = await PostalMime.parse(back.raw)
    expect(q.messageId).toBe(messageId)
    const rows = await store.listMessages('INBOX.Sent', {})
    expect(rows.messages[0]).toMatchObject({ subject: 'Grüße', from: [{ name: 'Jo Example', address: 'joe@example.com' }] })

    const receipt = buildReadReceipt({ from: user, to: 'ann@example.com', subject: 'Read: Grüße', original: { messageId } })
    expect((await sub.send({ from: user, to: ['ann@example.com'], raw: receipt.raw })).accepted).toEqual(['ann@example.com'])
    expect((await PostalMime.parse(postfix.sent[1].raw)).subject).toBe('Read: Grüße')
  })
})

describe('real SieveStore', () => {
  it('retries after a connection that never answered', async () => {
    const sim = createSieveSim({ users: { [user]: password } })
    let n = 0
    // The first connection gets no greeting; later ones reach the server.
    const connect = () => (n++ === 0 ? replay([]) : sim.connect())
    const config = { sieve: { connect, loginTimeout: 50 } }
    await expect(createSieveStore({ user, password, config })).rejects.toMatchObject({ code: 'MAIL_SERVER' })
    const sv = await createSieveStore({ user, password, config })
    open.push(sv)
    expect(await sv.listScripts()).toEqual([])
    // A store whose connection died reconnects on the next call.
    sv.client.fail(null)
    expect(await sv.listScripts()).toEqual([])
    expect(n).toBe(3)
  })

  it('rejects a wrong password', async () => {
    const sim = createSieveSim({ users: { [user]: password } })
    await expect(createSieveStore({ user, password: 'x', config: { sieve: { connect: sim.connect } } })).rejects.toMatchObject({ code: 'AUTH_FAILED' })
  })
})
