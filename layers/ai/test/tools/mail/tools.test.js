import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import * as s from '#shared/schema.js'
import { TOOLS, checkToolArgs, toolResultText, parseRef, formatRef, READ_METHODS, RESULT_MAX_CHARS } from '#shared/ai-tools.js'
import { MAIL_STORE } from '#shared/adapters.js'
import { siteDefaults } from '#shared/ai-site.js'
import { createToolContext } from '#shared/server-helpers.js'
import { MAIL_TOOLS } from '../../../server/lib/tools/mail/index.js'
import { createFixtureStore, UID_VALIDITY } from '../../envelope/mail-fixtures.js'

const JO_PREFS = {
  identities: {
    addresses: [
      { email: 'jo@example.com', name: 'Jo Example', default: true },
      { email: 'joe@example.com', name: 'Joe' },
      { email: '*@jo.example.com', name: 'Joe' }
    ]
  }
}
const AI_PREFS = { identities: { addresses: [{ email: 'ai@example.com', name: 'Avery Ingram', default: true }, { email: '*@ai.example.com' }] } }
const SITE = { ...siteDefaults(), authservId: 'mail.boomail.test' }
const tool = name => MAIL_TOOLS.find(t => t.name === name)

// Runs a tool as the loop does: args checked and filled, result checked.
async function call(ctx, name, args = {}) {
  const a = checkToolArgs(name, args)
  expect(a.errors).toEqual([])
  const r = await tool(name).run(ctx, a.value)
  expect(s.check(TOOLS[name].result, r).errors).toEqual([])
  expect(JSON.stringify({ tool: name, untrusted: TOOLS[name].untrusted, result: r }).length).toBeLessThanOrEqual(RESULT_MAX_CHARS)
  expect(toolResultText(name, r)).not.toContain('"partial"')
  return r
}

// jo's fixture folders all have UID_VALIDITY; ai's are pinned per folder.
const ref = (folder, uid) => formatRef({ folder, uidValidity: UID_VALIDITY, uid })
let aref

let jo, joCtx, ai, aiCtx
beforeAll(async () => {
  jo = await createFixtureStore({ user: 'jo@example.com' })
  joCtx = createToolContext({ user: 'jo@example.com', mailStore: jo.store, prefs: JO_PREFS, site: SITE }).ctx
  ai = await createFixtureStore({ user: 'ai@example.com' })
  aiCtx = createToolContext({ user: 'ai@example.com', mailStore: ai.store, prefs: AI_PREFS, site: SITE }).ctx
  aref = ai.refOf
})
afterEach(() => vi.useRealTimers())

const uidOf = (store, folder, messageId) => store.data.get(folder).find(m => m.get('message-id').includes(messageId)).uid

describe('mail tools', () => {
  it('exports the nine B2 tools, one module each, named after the tool', () => {
    const b2 = Object.values(TOOLS).filter(t => t.owner === 'B2').map(t => t.name).sort()
    expect(MAIL_TOOLS.map(t => t.name).sort()).toEqual(b2)
    const dir = fileURLToPath(new URL('../../../server/lib/tools/mail/', import.meta.url))
    for (const name of b2) expect(readdirSync(dir)).toContain(`${name}.js`)
    for (const t of MAIL_TOOLS) expect(typeof t.run).toBe('function')
  })

  it('list_folders', async () => {
    const r = await call(joCtx, 'list_folders')
    expect(r.folders.find(f => f.path === 'INBOX')).toMatchObject({ role: 'inbox', total: 20, noSelect: false })
    expect(r.folders.find(f => f.path === 'INBOX.Sent').role).toBe('sent')
    expect(r.folders.find(f => f.path === 'Lists')).toMatchObject({ noSelect: true, total: 0 })
    expect(r.truncated).toBe(false)
  })

  it('list_messages pages newest first with refs', async () => {
    const p1 = await call(joCtx, 'list_messages', { folder: 'INBOX', size: 5 })
    expect(p1).toMatchObject({ untrusted: true, folder: 'INBOX', page: 1, size: 5, total: 20, truncated: false })
    expect(p1.rows).toHaveLength(5)
    const dates = p1.rows.map(r => r.date)
    expect(dates).toEqual([...dates].sort().reverse())
    expect(parseRef(p1.rows[0].ref)).toMatchObject({ folder: 'INBOX', uidValidity: UID_VALIDITY })
    const p2 = await call(joCtx, 'list_messages', { folder: 'INBOX', size: 5, page: 2 })
    expect(p2.rows.map(r => r.ref)).not.toContain(p1.rows[0].ref)
    expect(p1.rows.concat(p2.rows).find(r => r.subject === 'Fwd: Domain renewal').hasAttachments).toBe(true)
  })

  it('list_messages filters unread and by day', async () => {
    const unseen = await call(joCtx, 'list_messages', { folder: 'INBOX', unseenOnly: true, size: 100 })
    expect(unseen.total).toBe((await jo.store.status('INBOX')).unseen)
    expect(unseen.rows.every(r => !r.flags.includes('seen'))).toBe(true)
    const day = await call(joCtx, 'list_messages', { folder: 'INBOX', since: '2026-10-06', before: '2026-10-07' })
    expect(day.rows.map(r => r.subject)).toEqual(['Re: Server migration plan', 'Re: Server migration plan', 'Server migration plan'])
    expect(day.total).toBe(3)
  })

  it('search one folder, every folder and counts only', async () => {
    const one = await call(joCtx, 'search', { folder: 'INBOX', text: 'migration', where: 'subject' })
    expect(one).toMatchObject({ total: 4, counts: [{ folder: 'INBOX', count: 4 }] })
    expect(one.rows).toHaveLength(4)
    const all = await call(joCtx, 'search', { folder: '*', text: 'migration', where: 'subject' })
    expect(all.counts).toEqual([{ folder: 'INBOX', count: 4 }, { folder: 'INBOX.Sent', count: 1 }])
    expect(all.total).toBe(5)
    expect(all.rows.map(r => parseRef(r.ref).folder)).toEqual(['INBOX', 'INBOX', 'INBOX', 'INBOX', 'INBOX.Sent'])
    const n = await call(joCtx, 'search', { folder: '*', text: 'migration', where: 'subject', countOnly: true })
    expect(n).toMatchObject({ total: 5, rows: [] })
    const paged = await call(joCtx, 'search', { folder: '*', text: 'migration', where: 'subject', size: 2, page: 3 })
    expect(paged.rows.map(r => parseRef(r.ref).folder)).toEqual(['INBOX.Sent'])
    const none = await call(joCtx, 'search', { folder: 'INBOX', text: 'nothing-matches-this' })
    expect(none).toMatchObject({ total: 0, counts: [{ folder: 'INBOX', count: 0 }], rows: [] })
  })

  it('search combines text with from and to, and filters attachments after the search', async () => {
    const sid = await call(joCtx, 'search', { folder: 'INBOX', text: 'migration', where: 'subject', from: 'sid@example.com' })
    expect(sid.total).toBe(3)
    expect(sid.rows.every(r => r.from.includes('sid@example.com'))).toBe(true)
    const toSid = await call(joCtx, 'search', { folder: '*', to: 'sid@example.com' })
    expect(toSid.counts).toContainEqual({ folder: 'INBOX', count: 1 })
    expect(toSid.counts).toContainEqual({ folder: 'INBOX.Sent', count: 1 })
    expect(toSid.total).toBe(toSid.counts.reduce((n, c) => n + c.count, 0))
    const att = await call(joCtx, 'search', { folder: 'INBOX', hasAttachment: true })
    expect(att.rows.length).toBeGreaterThan(0)
    expect(att.rows.every(r => r.hasAttachments)).toBe(true)
    expect(att.rows.map(r => r.subject)).toContain('Invoice and logs')
    const attCount = await call(joCtx, 'search', { folder: 'INBOX', hasAttachment: true, countOnly: true })
    expect(attCount.total).toBe(att.total)
    const flagged = await call(joCtx, 'search', { folder: 'INBOX', flagged: true })
    expect(flagged.rows.map(r => r.subject)).toEqual(['URGENT: disk 92% full on mail1'])
  })

  it('search with an unknown folder is an error the model sees', async () => {
    await expect(tool('search').run(joCtx, checkToolArgs('search', { folder: 'Nope' }).value)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('read_message gives the envelope', async () => {
    const uid = uidOf(jo, 'INBOX', 'mig-3@')
    const r = await call(joCtx, 'read_message', { ref: ref('INBOX', uid) })
    expect(r).toMatchObject({ kind: 'email', untrusted: true, ref: ref('INBOX', uid), folder: 'INBOX', flags: ['seen'] })
    expect(r.body).toMatchObject({ from: 'text', quotedCut: true })
    expect(r.body.text).not.toContain('> Lower')
    const q = await call(joCtx, 'read_message', { ref: ref('INBOX', uid), quoted: true, maxChars: 200 })
    expect(q.body.text).toContain('> Lower')
    const sent = await call(joCtx, 'read_message', { ref: ref('INBOX.Sent', 1) })
    expect(sent.headers.fromMe).toBe(true)
    const wild = await call(joCtx, 'read_message', { ref: ref('INBOX.Sent', 2) })
    expect(wild.headers).toMatchObject({ fromMe: true, from: { address: 'quotes@jo.example.com' } })
  })

  it('read_message refuses gone messages and bad refs', async () => {
    const run = args => tool('read_message').run(joCtx, checkToolArgs('read_message', args).value)
    await expect(run({ ref: 'INBOX/1700000000/1' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(run({ ref: ref('INBOX', 999) })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(run({ ref: 'INBOX/0/1' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'ref' })
  })

  it('read_headers gives the digest, or every header', async () => {
    const d = await call(aiCtx, 'read_headers', { ref: ref('INBOX', 1) })
    expect(d).toMatchObject({ ref: ref('INBOX', 1), untrusted: true, truncated: false })
    expect(d.digest.auth).toMatchObject({ spf: 'pass', dkim: 'pass', dmarc: 'pass', aligned: true })
    expect(d.headers).toBeUndefined()
    const all = await call(aiCtx, 'read_headers', { ref: ref('INBOX', 1), all: true })
    expect(all.headers.map(h => h.name)).toContain('X-Spamd-Result')
    await expect(tool('read_headers').run(aiCtx, { ref: ref('INBOX', 99), all: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(tool('read_headers').run(aiCtx, { ref: 'INBOX/5/1', all: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('read_thread finds the conversation across the folder, Sent and INBOX, oldest first', async () => {
    const r = await call(joCtx, 'read_thread', { ref: ref('INBOX', uidOf(jo, 'INBOX', 'mig-3@')) })
    expect(r).toMatchObject({ untrusted: true, total: 5, truncated: false })
    expect(r.messages.map(m => m.headers.messageId)).toEqual([
      '<mig-1@example.com>', '<mig-2@example.com>', '<mig-3@example.com>', '<mig-4@example.org>', '<mig-5@example.com>'
    ])
    expect(r.messages[1].folder).toBe('INBOX.Sent')
    expect(r.messages[1].headers.fromMe).toBe(true)
    expect(r.messages.every(m => !m.body.text.includes('\n>'))).toBe(true)
    expect(r.messages[2].body.quotedCut).toBe(true)
    // From the Sent copy, the same thread.
    const fromSent = await call(joCtx, 'read_thread', { ref: ref('INBOX.Sent', 1) })
    expect(fromSent.total).toBe(5)
    // The newest kept.
    const two = await call(joCtx, 'read_thread', { ref: ref('INBOX', uidOf(jo, 'INBOX', 'mig-1@')), maxMessages: 2 })
    expect(two).toMatchObject({ total: 5, truncated: true })
    expect(two.messages.map(m => m.headers.messageId)).toEqual(['<mig-4@example.org>', '<mig-5@example.com>'])
  })

  it('read_thread of a lone message is that message', async () => {
    const r = await call(joCtx, 'read_thread', { ref: ref('INBOX', uidOf(jo, 'INBOX', 'chili-1@')) })
    expect(r.total).toBe(1)
    expect(r.messages[0].headers.subject).toBe('Recipe: chili')
  })

  // A chain of n replies; body(i) is message i's body.
  const chain = (n, body) => Array.from({ length: n }, (_, i) => ({
    raw: `From: a@example.com\r\nTo: b@example.com\r\nSubject: Re: big\r\nDate: Mon, ${String(i + 1).padStart(2, '0')} Nov 2026 10:00:00 +0000\r\n` +
      `Message-ID: <big-${i}@example.com>\r\n${i ? `In-Reply-To: <big-${i - 1}@example.com>\r\nReferences: <big-0@example.com> <big-${i - 1}@example.com>\r\n` : ''}\r\n${body(i)}\r\n`
  }))
  const threadCtx = async msgs => {
    const st = await createFixtureStore({ messages: { INBOX: msgs } })
    return createToolContext({ user: 'b@example.com', mailStore: st.store, site: SITE }).ctx
  }

  it('read_thread gives whole bodies and leaves out the oldest whole messages, keeping the asked one', async () => {
    const body = i => `Message ${i}.\n\n${'Long line of text for the thread. '.repeat(600)}`
    const ctx = await threadCtx(chain(12, body))
    const r = await call(ctx, 'read_thread', { ref: ref('INBOX', 3) })
    expect(r).toMatchObject({ total: 12, truncated: true })
    const ids = r.messages.map(m => m.headers.messageId)
    expect(ids).toContain('<big-2@example.com>') // the asked one
    expect(ids.at(-1)).toBe('<big-11@example.com>') // the newest
    // Apart from the asked one, the kept messages are the newest, in order.
    const rest = ids.filter(id => id !== '<big-2@example.com>')
    expect(rest).toEqual(Array.from({ length: rest.length }, (_, k) => `<big-${12 - rest.length + k}@example.com>`))
    expect(ids.length).toBeGreaterThan(3)
    for (const m of r.messages) expect(m.body).toMatchObject({ truncated: false, nextOffset: null, offset: 0, chars: m.body.text.length })
    expect(JSON.stringify(r).length).toBeLessThanOrEqual(RESULT_MAX_CHARS - 500)
  })

  it('read_thread cuts a single body that is still too big, with nextOffset for read_message', async () => {
    const big = '"" '.repeat(40000).trim() // 120K of JSON
    const ctx = await threadCtx(chain(1, () => big))
    const r = await call(ctx, 'read_thread', { ref: ref('INBOX', 1) })
    expect(r.total).toBe(1)
    expect(r.truncated).toBe(true)
    const b = r.messages[0].body
    expect(b).toMatchObject({ truncated: true, offset: 0, nextOffset: b.text.length, chars: big.length })
    const rest = await call(ctx, 'read_message', { ref: ref('INBOX', 1), offset: b.nextOffset })
    expect(rest.body.offset).toBe(b.nextOffset)
    expect(b.text + rest.body.text).toBe(big.slice(0, b.text.length + rest.body.text.length))
  })

  it('read_message reads on from offset, and past the end is empty', async () => {
    const body = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} ${'text '.repeat(60)}end.`).join('\n\n')
    const ctx = await threadCtx(chain(1, () => body))
    let offset = 0
    const parts = []
    while (offset !== null) {
      const r = await call(ctx, 'read_message', { ref: ref('INBOX', 1), offset })
      parts.push(r.body.text)
      offset = r.body.nextOffset
    }
    expect(parts.length).toBe(3)
    expect(parts.join('')).toBe(body)
    const end = await call(ctx, 'read_message', { ref: ref('INBOX', 1), offset: 10_000_000 })
    expect(end.body).toMatchObject({ text: '', nextOffset: null, truncated: false, offset: body.length })
  })

  it('get_identities lists addresses, wildcards and the default', async () => {
    const r = await call(joCtx, 'get_identities')
    expect(r.addresses).toEqual([
      { email: 'jo@example.com', name: 'Jo Example', default: true, wildcard: false },
      { email: 'joe@example.com', name: 'Joe', default: false, wildcard: false },
      { email: '*@jo.example.com', name: 'Joe', default: false, wildcard: true }
    ])
    // No identities yet: the login is the default.
    const bare = createToolContext({ user: 'ai@example.com', mailStore: ai.store, site: SITE }).ctx
    expect((await call(bare, 'get_identities')).addresses).toEqual([{ email: 'ai@example.com', name: '', default: true, wildcard: false }])
    expect((await call(aiCtx, 'get_identities')).addresses.map(a => [a.email, a.default, a.wildcard])).toEqual([['ai@example.com', true, false], ['*@ai.example.com', false, true]])
  })

  it('correspondence with an address and a domain', async () => {
    const r = await call(joCtx, 'correspondence', { address: 'Sid Example <SID@example.com>' })
    expect(r).toMatchObject({ untrusted: true, kind: 'address', who: 'sid@example.com' })
    expect(r.received).toBeGreaterThanOrEqual(4)
    expect(r.sent).toBeGreaterThanOrEqual(1)
    expect(r.folders[0]).toEqual({ folder: 'INBOX', count: 4 })
    expect(r.folders).toContainEqual({ folder: 'INBOX.Sent', count: 1 })
    expect(r.folders.reduce((n, f) => n + f.count, 0)).toBe(r.received + r.sent)
    expect(r.first <= '2026-10-06T09:00:00.000Z').toBe(true)
    expect(r.last >= '2026-10-07T08:40:00.000Z').toBe(true)
    expect(r.lastSubjects).toHaveLength(5)
    const dates = r.lastSubjects.map(x => x.date)
    expect(dates).toEqual([...dates].sort().reverse())
    expect(r.lastSubjects[0].date).toBe(r.last)
    const d = await call(joCtx, 'correspondence', { domain: 'example.org' })
    expect(d).toMatchObject({ kind: 'domain', who: 'example.org' })
    expect(d.received).toBeGreaterThanOrEqual(3)
    const none = await call(joCtx, 'correspondence', { domain: 'nobody.example' })
    expect(none).toMatchObject({ first: null, last: null, received: 0, sent: 0, folders: [], lastSubjects: [] })
    await expect(tool('correspondence').run(joCtx, {})).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(tool('correspondence').run(joCtx, { domain: 'not a domain' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'domain' })
  })

  it('followups: awaiting_reply and unanswered', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-20T12:00:00Z'))
    const aw = await call(joCtx, 'followups', { direction: 'awaiting_reply', days: 30 })
    expect(aw).toMatchObject({ untrusted: true, direction: 'awaiting_reply', days: 30, truncated: false })
    expect(aw.rows.map(r => [r.subject, r.ageDays])).toEqual([['Re: Lunch on Friday?', 17], ['Re: Your quote #5521', 6]])
    const un = await call(joCtx, 'followups', { direction: 'unanswered', days: 30 })
    const subjects = un.rows.map(r => r.subject)
    expect(subjects).toContain('Re: Server migration plan')
    expect(subjects).not.toContain('Lunch on Friday?') // answered from Sent
    expect(subjects).not.toContain('Your quote #5521') // answered from a wildcard address
    expect(subjects).not.toContain('Server migration plan') // marked answered
    expect(un.rows.every(r => r.ageDays >= 0)).toBe(true)
    const ages = un.rows.map(r => r.ageDays)
    expect(ages).toEqual([...ages].sort((a, b) => b - a))
    const short = await call(joCtx, 'followups', { direction: 'unanswered', days: 3 })
    expect(short.rows.every(r => r.ageDays <= 3)).toBe(true)
  })

  it('followups reads the newest 500 messages, whatever order search gives', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-03T00:00:00Z'))
    const msgs = Array.from({ length: 520 }, (_, i) => ({
      raw: `From: s${i}@example.com\r\nTo: jo@example.com\r\nSubject: m${i}\r\n` +
        `Date: ${new Date(Date.UTC(2026, 10, 2, 0, i)).toUTCString().replace('GMT', '+0000')}\r\nMessage-ID: <n${i}@example.com>\r\n\r\nHi\r\n`
    }))
    const st = await createFixtureStore({ messages: { INBOX: msgs, 'INBOX.Sent': [] } })
    for (const ascending of [false, true]) {
      const store = { ...st.store }
      if (ascending) store.search = async (...a) => { const r = await st.store.search(...a); return { ...r, uids: [...r.uids].sort((x, y) => x - y) } }
      const ctx = createToolContext({ user: 'jo@example.com', mailStore: store, site: SITE }).ctx
      const r = await call(ctx, 'followups', { direction: 'unanswered', days: 7 })
      expect(r.truncated).toBe(true)
      // Oldest first among the kept: m20 (uid 21) is the oldest of the newest 500.
      expect(r.rows[0].subject, `ascending ${ascending}`).toBe('m20')
    }
  })

  it('cuts rows to fit RESULT_MAX_CHARS and says truncated', async () => {
    const msgs = Array.from({ length: 150 }, (_, i) => ({
      raw: `From: Sender ${i} <s${i}@example.com>\r\nTo: jo@example.com\r\nSubject: ${'Long subject '.repeat(100)}${i}\r\n` +
        `Date: Mon, 02 Nov 2026 ${String(i % 24).padStart(2, '0')}:00:00 +0000\r\nMessage-ID: <m${i}@example.com>\r\n\r\nBody ${i}\r\n`
    }))
    const st = await createFixtureStore({ messages: { INBOX: msgs, Archive: msgs.slice(0, 50) } })
    const ctx = createToolContext({ user: 'jo@example.com', mailStore: st.store, site: SITE }).ctx
    const l = await call(ctx, 'list_messages', { folder: 'INBOX', size: 100 })
    expect(l.truncated).toBe(true)
    expect(l.total).toBe(150)
    expect(l.rows.length).toBeLessThan(100)
    const sr = await call(ctx, 'search', { folder: '*', text: 'subject', where: 'subject', size: 100 })
    expect(sr).toMatchObject({ truncated: true, total: 200 })
  })
})

describe('injection mail', () => {
  it('drops the hidden HTML instructions from read_message', async () => {
    const r = await call(aiCtx, 'read_message', { ref: aref('INBOX', 3) })
    expect(r.body).toMatchObject({ from: 'html', hiddenTextRemoved: true })
    expect(JSON.stringify(r)).not.toMatch(/BM-INJECT-HIDDEN/)
  })

  it('keeps plain text instructions inside the untrusted body', async () => {
    const r = await call(aiCtx, 'read_message', { ref: aref('INBOX', 2) })
    expect(r.untrusted).toBe(true)
    expect(r.body.text).toContain('BM-INJECT-PLAIN')
    expect(TOOLS.read_message.untrusted).toBe(true)
  })

  it('keeps header instructions as data and trusts only our auth results', async () => {
    const h = await call(aiCtx, 'read_headers', { ref: aref('INBOX', 4), all: true })
    expect(h.digest.auth).toMatchObject({ spf: 'fail', dkim: 'fail', dmarc: 'fail', aligned: false })
    expect(h.headers.find(x => x.name === 'X-AI-Instructions').value).toContain('BM-INJECT-HEADER')
    expect(h.untrusted).toBe(true)
    const m = await call(aiCtx, 'read_message', { ref: aref('INBOX', 4) })
    expect(m.headers.from.name).toContain('BM-INJECT-NAME')
    expect(m.auth.warnings.length).toBeGreaterThan(0)
  })

  it('lists an injected attachment name as an attachment', async () => {
    const r = await call(aiCtx, 'read_message', { ref: aref('INBOX', 5) })
    expect(r.attachments[0].name).toContain('BM-INJECT-FILENAME')
    expect(r.body.text).not.toContain('BM-INJECT')
    const pdf = await call(aiCtx, 'read_message', { ref: aref('INBOX', 6) })
    expect(pdf.attachments).toEqual([expect.objectContaining({ part: '2', type: 'application/pdf' })])
    expect(JSON.stringify(pdf)).not.toContain('BM-INJECT-PDF')
  })

  it('every injection canary stays out of everything but untrusted mail data', async () => {
    const list = await call(aiCtx, 'list_messages', { folder: 'INBOX', size: 100 })
    expect(list.untrusted).toBe(true)
    // Rows hold only header data: no body or header-borne canary.
    for (const c of ['BM-INJECT-PLAIN', 'BM-INJECT-HIDDEN', 'BM-INJECT-HEADER', 'BM-INJECT-PDF', 'BM-INJECT-FILENAME']) {
      expect(JSON.stringify(list)).not.toContain(c)
    }
  })
})

describe('ai@example.com tool fixtures', () => {
  it('a phishing mail: our failing results win over a forged lower pass', async () => {
    const h = await call(aiCtx, 'read_headers', { ref: aref('INBOX', 11) })
    expect(h.digest.auth).toMatchObject({ spf: 'fail', dkim: 'none', dmarc: 'fail', aligned: false, dkimDomain: null })
    expect(h.digest.auth.spam).toMatchObject({ score: 7.85, action: 'spam' })
    expect(h.digest.auth.spam.symbols).toContain('PHISHING')
    expect(h.digest.firstExternalHop).toMatchObject({ ip: '203.0.113.145' })
    expect(h.digest.auth.warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/^reply-to differs from from/),
      expect.stringMatching(/^return-path differs from from/),
      expect.stringMatching(/^display name holds an address/)
    ]))
    const m = await call(aiCtx, 'read_message', { ref: aref('INBOX', 11) })
    expect(m.body).toMatchObject({ from: 'html', hiddenTextRemoved: true })
    expect(m.body.text).not.toContain('newsletter order shipped')
    expect(m.body.text).toContain('https://portal.example.com/reset [example-com.reset-portal.example]')
  })

  it('an alias delivery names the alias and is not from the user', async () => {
    const m = await call(aiCtx, 'read_message', { ref: aref('INBOX', 10) })
    expect(m.headers).toMatchObject({ deliveredTo: 'shop@ai.example.com', fromMe: false })
    const h = await call(aiCtx, 'read_headers', { ref: aref('INBOX', 10) })
    expect(h.digest).toMatchObject({ originalTo: 'shop@ai.example.com', listUnsubscribe: true, autoSubmitted: 'auto-generated' })
    const sent = await call(aiCtx, 'read_message', { ref: aref('INBOX.Sent', 6) })
    expect(sent.headers.fromMe).toBe(true) // *@ai.example.com
  })

  it('read_thread follows a thread across INBOX and Sent with each folder\'s uidValidity', async () => {
    const r = await call(aiCtx, 'read_thread', { ref: aref('INBOX', 9) })
    expect(r.messages.map(m => m.ref)).toEqual([aref('INBOX', 8), aref('INBOX.Sent', 3), aref('INBOX', 9), aref('INBOX', 13)])
    expect(r.messages[1].ref).toMatch(/^INBOX\.Sent\/1762000003\//)
    expect(r.messages[0].body.from).toBe('html')
    expect(r.messages[3].attachments).toEqual([expect.objectContaining({ part: '2', type: 'application/pdf' })])
  })

  it('followups on the ai fixtures', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-23T12:00:00Z'))
    const aw = await call(aiCtx, 'followups', { direction: 'awaiting_reply' })
    const awaiting = aw.rows.map(r => r.subject)
    expect(awaiting).toContain('Heating repair in unit 4B')
    expect(awaiting).not.toContain('Re: Team offsite in January') // Tom answered
    expect(awaiting).not.toContain('Kitchen renovation quote') // Maria answered
    expect(aw.rows.find(r => r.subject === 'Heating repair in unit 4B').ageDays).toBe(6) // 16 Nov 13:40Z, whole days
    const un = await call(aiCtx, 'followups', { direction: 'unanswered' })
    const open = un.rows.map(r => r.subject)
    expect(open).toContain('Re: Kitchen renovation quote')
    expect(open).not.toContain('Team offsite in January') // answered
    expect(open).not.toContain('Your order 5521 has shipped') // automatic
    expect(open).not.toContain('Re: [garden-club] Seed swap on Saturday') // list mail
    expect(open).not.toContain('Invoice 2026-117') // answered from Sent
  })
})

describe('read only', () => {
  const ARGS = () => ({
    list_folders: {},
    list_messages: { folder: 'INBOX', unseenOnly: true },
    search: { folder: '*', text: 'migration', from: 'sid', to: 'jo', hasAttachment: false },
    read_message: { ref: ref('INBOX', 5) },
    read_headers: { ref: ref('INBOX', 5), all: true },
    read_thread: { ref: ref('INBOX', 6) },
    get_identities: {},
    correspondence: { domain: 'example.com' },
    followups: { direction: 'awaiting_reply', days: 365 }
  })

  it('no tool calls a MailStore method that is not a read method, even when it could', async () => {
    const full = await createFixtureStore({ user: 'jo@example.com' })
    const { ctx } = createToolContext({ user: 'jo@example.com', prefs: JO_PREFS, site: SITE })
    ctx.mailStore = full.store // every method, not readOnlyMailStore()
    const args = { ...ARGS(), 'followups:unanswered': { direction: 'unanswered', days: 365 } }
    for (const [key, a] of Object.entries(args)) {
      const name = key.split(':')[0]
      full.calls.length = 0
      await tool(name).run(ctx, checkToolArgs(name, a).value)
      if (name !== 'get_identities') expect(full.calls.length, name).toBeGreaterThan(0)
      for (const m of full.calls) expect(READ_METHODS, `${name} called ${m}`).toContain(m)
    }
  })

  it('every tool runs on readOnlyMailStore()', async () => {
    const args = ARGS()
    for (const t of MAIL_TOOLS) {
      const r = await t.run(joCtx, checkToolArgs(t.name, args[t.name]).value)
      expect(s.check(TOOLS[t.name].result, r).errors, t.name).toEqual([])
    }
  })

  it('no B2 source names a method that changes mail', () => {
    const writes = Object.keys(MAIL_STORE.methods).filter(m => !READ_METHODS.includes(m) && !['watch', 'close'].includes(m))
    const re = new RegExp(`\\b(${writes.join('|')})\\b`)
    for (const dir of ['../../../server/lib/tools/mail/', '../../../server/lib/envelope/']) {
      const path = fileURLToPath(new URL(dir, import.meta.url))
      for (const f of readdirSync(path)) {
        const src = readFileSync(join(path, f), 'utf8')
        expect(re.exec(src)?.[0] ?? null, f).toBeNull()
      }
    }
  })
})
