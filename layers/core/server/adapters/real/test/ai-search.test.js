// Phase 4 (AI) MailStore additions on the real adapter: the search criteria
// (since, before, unseen, flagged, header, countOnly) and fetchHeaders, on
// Dovecot 2.4 transcripts and the scripted server.

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { mailStoreSuite, testMessage } from '#shared/adapters.js'
import { createMailStore } from '../index.js'
import { searchCriteria, uidBatches, FETCH_BATCH } from '../mail-store.js'
import { REQUIRED_CAPABILITIES } from '../../../protocols/imap.js'
import { encodeParts } from '../../../protocols/tokenizer.js'
import { createDovecotSim, DOVECOT_CAPS } from '../../../protocols/test/dovecot-sim.js'
import { replay, S, C, CLOSE } from '../../../protocols/test/sockets.js'

const user = 'jo@example.com'
const password = 'boo'
const NO_ESEARCH = DOVECOT_CAPS.split(' ').filter(x => x !== 'ESEARCH').join(' ')
const REQUIRED_NO_ESEARCH = REQUIRED_CAPABILITIES.filter(x => x !== 'ESEARCH')

let open = []
afterEach(async () => {
  await Promise.all(open.map(x => x.close()))
  open = []
})

const login = (caps = DOVECOT_CAPS) => [
  S('* OK [CAPABILITY IMAP4rev1 SASL-IR LOGIN-REFERRALS ID ENABLE IDLE LITERAL+ AUTH=PLAIN] Dovecot ready.'),
  C(`A1 LOGIN ${user} ${password}`),
  S(`A1 OK [CAPABILITY ${caps}] Logged in`)
]
const select = (tag, folder, uidValidity = 1730000005) => [
  C(`${tag} SELECT ${folder}`),
  S('* 3 EXISTS'), S(`* OK [UIDVALIDITY ${uidValidity}] UIDs valid`), S('* OK [UIDNEXT 10] Predicted next UID'),
  S(`${tag} OK [READ-WRITE] Select completed (0.001 + 0.000 secs).`)
]
const logout = tag => [C(`${tag} LOGOUT`), S('* BYE Logging out'), S(`${tag} OK Logout completed.`), CLOSE]

async function onTranscript(script, imap = {}) {
  let sock
  const store = await createMailStore({ user, password, config: { imap: { connect: () => (sock = replay(script)), idleClose: 0, ...imap } } })
  return { store, state: () => sock.state }
}

const wire = criteria => Buffer.concat(encodeParts(criteria)).toString('utf8').replace(/\r\n$/, '')

describe('searchCriteria', () => {
  it('ANDs every criterion and adds none for an empty q', () => {
    expect(wire(searchCriteria({}))).toBe('ALL')
    expect(wire(searchCriteria({ q: '   ', where: 'subject' }))).toBe('ALL')
    expect(wire(searchCriteria({ since: '2026-11-02', before: '2026-12-01', unseen: true, flagged: false })))
      .toBe('SENTSINCE 2-Nov-2026 SENTBEFORE 1-Dec-2026 UNSEEN UNFLAGGED')
    expect(wire(searchCriteria({ unseen: false, flagged: true }))).toBe('SEEN FLAGGED')
    expect(wire(searchCriteria({ q: 'ann', where: 'people', filter: 'bo' })))
      .toBe('OR OR FROM "ann" TO "ann" CC "ann" OR OR SUBJECT "bo" FROM "bo" TO "bo"')
    expect(wire(searchCriteria({ q: 'x', where: 'all' }))).toBe('OR OR OR OR FROM "x" TO "x" CC "x" SUBJECT "x" BODY "x"')
  })

  it('keeps every value inside one string, so nothing can add criteria', () => {
    expect(wire(searchCriteria({ q: 'a" OR ALL "', where: 'subject' }))).toBe('SUBJECT "a\\" OR ALL \\""')
    expect(wire(searchCriteria({ header: { name: 'X-Tag', value: ') ALL (' } }))).toBe('HEADER X-Tag ") ALL ("')
    expect(wire(searchCriteria({ header: { name: 'List-Id', value: '' } }))).toBe('HEADER List-Id ""')
    // A name that is not an atom goes out quoted.
    expect(wire(searchCriteria({ header: { name: 'X-"odd"', value: 'v' } }))).toBe('HEADER "X-\\"odd\\"" "v"')
    // A line break makes a literal: the server reads it as data, not a command.
    expect(wire(searchCriteria({ header: { name: 'Subject', value: 'a\r\nA2 DELETE INBOX' } })))
      .toBe('HEADER Subject {18+}\r\na\r\nA2 DELETE INBOX')
    expect(wire(searchCriteria({ q: '日本', where: 'body' }))).toBe('BODY {6+}\r\n日本')
  })

  it('refuses bad days, header names and NUL', () => {
    expect(() => searchCriteria({ since: '2026-02-30' })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST', field: 'since' }))
    expect(() => searchCriteria({ before: '2026-13-01' })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST', field: 'before' }))
    expect(() => searchCriteria({ header: { name: 'Bad Name', value: 'x' } })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }))
    expect(() => searchCriteria({ header: { name: 'X:Y', value: 'x' } })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }))
    expect(() => searchCriteria({ q: 'a\0b', where: 'subject' })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }))
    expect(() => searchCriteria({ q: 'a', where: 'bcc' })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST', field: 'where' }))
  })
})

describe('uidBatches', () => {
  it('sorts, drops repeats and cuts into batches', () => {
    expect(uidBatches([9, 3, 3, 1], 2)).toEqual([[1, 3], [9]])
    expect(uidBatches([])).toEqual([])
    const big = Array.from({ length: 1201 }, (_, i) => 2 * i + 1)
    const b = uidBatches(big)
    expect(b.map(x => x.length)).toEqual([FETCH_BATCH, FETCH_BATCH, 201])
  })
})

describe('real MailStore search on a transcript', () => {
  it('sends the criteria, counts with ESEARCH and checks options before the server', async () => {
    const evil = 'a\r\nA9 DELETE INBOX'
    const { store, state } = await onTranscript([
      ...login(),
      ...select('A2', 'INBOX'),
      C('A3 UID SORT (REVERSE DATE) UTF-8 SUBJECT "say \\"hi\\"" SENTSINCE 2-Nov-2026 SENTBEFORE 1-Dec-2026 UNSEEN UNFLAGGED HEADER List-Id "<x) OR ALL (y>"'),
      S('* SORT 9 4'),
      S('A3 OK Sort completed (0.001 + 0.000 secs).'),
      C('A4 UID SEARCH RETURN (COUNT) CHARSET UTF-8 SEEN FLAGGED'),
      S('* ESEARCH (TAG "A4") UID COUNT 0'),
      S('A4 OK Search completed (0.001 + 0.000 secs).'),
      C(`A5 UID SORT (REVERSE DATE) UTF-8 HEADER X-Note {${Buffer.byteLength(evil)}+}\r\n${evil}`),
      S('* SORT'),
      S('A5 OK Sort completed (0.001 + 0.000 secs).'),
      C('A6 UID SEARCH RETURN (COUNT) CHARSET UTF-8 ALL'),
      S('* ESEARCH (TAG "A6") UID COUNT 3'),
      S('A6 OK Search completed (0.001 + 0.000 secs).'),
      ...logout('A7')
    ])
    expect(await store.search('INBOX', {
      q: 'say "hi"', where: 'subject', since: '2026-11-02', before: '2026-12-01', unseen: true, flagged: false,
      header: { name: 'List-Id', value: '<x) OR ALL (y>' }
    })).toEqual({ uidValidity: 1730000005, uids: [9, 4] })
    expect(await store.search('INBOX', { unseen: false, flagged: true, countOnly: true })).toEqual({ uidValidity: 1730000005, uids: [], count: 0 })
    expect(await store.search('INBOX', { header: { name: 'X-Note', value: evil } })).toEqual({ uidValidity: 1730000005, uids: [] })
    expect(await store.search('INBOX', { q: '', countOnly: true })).toMatchObject({ uids: [], count: 3 })
    // Refused before any command is sent.
    await expect(store.search('INBOX', { since: '2026-02-30' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'since' })
    await expect(store.search('INBOX', { since: '2.11.2026' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(store.search('INBOX', { header: { name: 'Bad Name', value: 'x' } })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(store.search('INBOX', { unseen: 'yes' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(store.search('INBOX', { nope: 1 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await store.close()
    expect(state().errors).toEqual([])
    expect(state().done).toBe(true)
  })

  it('counts with a plain UID SEARCH when the server has no ESEARCH', async () => {
    const { store, state } = await onTranscript([
      ...login(NO_ESEARCH),
      ...select('A2', 'INBOX'),
      C('A3 UID SEARCH CHARSET UTF-8 UNSEEN'),
      S('* SEARCH 2 5 7'),
      S('A3 OK Search completed.'),
      C('A4 UID SEARCH CHARSET UTF-8 SUBJECT "nothing"'),
      S('* SEARCH'),
      S('A4 OK Search completed.'),
      ...logout('A5')
    ], { required: REQUIRED_NO_ESEARCH })
    expect(await store.search('INBOX', { unseen: true, countOnly: true })).toEqual({ uidValidity: 1730000005, uids: [], count: 3 })
    expect(await store.search('INBOX', { q: 'nothing', where: 'subject', countOnly: true })).toMatchObject({ count: 0 })
    await store.close()
    expect(state().errors).toEqual([])
  })
})

describe('real MailStore fetchHeaders on a transcript', () => {
  it('peeks at the header blocks, in the order asked, skipping flag updates and missing uids', async () => {
    const h4 = 'Subject: a long\r\n subject\r\nFrom: Ann <ann@example.com>\r\n\r\n'
    const h9 = Buffer.concat([Buffer.from('Subject: caf'), Buffer.from([0xe9]), Buffer.from('\r\nX-Spam: no\r\n\r\n')])
    const { store, state } = await onTranscript([
      ...login(),
      ...select('A2', 'INBOX.Lists', 7),
      C('A3 UID FETCH 4,9,12 (UID BODY.PEEK[HEADER])'),
      S(`* 1 FETCH (UID 4 BODY[HEADER] {${Buffer.byteLength(h4)}}\r\n${h4})`),
      S('* 2 FETCH (UID 9 FLAGS (\\Seen))'),
      S(Buffer.concat([Buffer.from(`* 3 FETCH (UID 9 BODY[HEADER] {${h9.length}}\r\n`), h9, Buffer.from(')\r\n')])),
      S('A3 OK Fetch completed (0.001 + 0.000 secs).'),
      C('A4 SELECT INBOX.Nope'),
      S('A4 NO [NONEXISTENT] Mailbox doesn\'t exist: INBOX.Nope'),
      ...logout('A5')
    ])
    const r = await store.fetchHeaders('INBOX.Lists', [12, 9, 4, 9, 'x', -1, 0])
    expect(r.uidValidity).toBe(7)
    expect(r.headers.map(h => h.uid)).toEqual([9, 4])
    expect(r.headers[1].raw).toBe(h4) // CRLF and folding as sent
    expect(r.headers[0].raw).toBe('Subject: caf\uFFFD\r\nX-Spam: no\r\n\r\n') // bad bytes replaced
    // Nothing to fetch: no FETCH, folder already open.
    expect(await store.fetchHeaders('INBOX.Lists', [])).toEqual({ uidValidity: 7, headers: [] })
    await expect(store.fetchHeaders('INBOX.Nope', [1])).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(store.fetchHeaders('INBOX.Lists', '1:*')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await store.close()
    expect(state().errors).toEqual([])
  })
})

describe('real MailStore with many messages', () => {
  const N = 2400
  let sim, store
  const commands = []

  beforeAll(async () => {
    sim = createDovecotSim({ users: { [user]: password }, commands })
    const day = i => new Date(Date.UTC(2026, 0, 1 + (i % 300), 12))
    sim.seed('INBOX.Big', Array.from({ length: N }, (_, i) => ({
      raw: testMessage({ subject: `Note ${i + 1}`, date: day(i), messageId: `<n${i + 1}@bm.test>`, body: `Body ${i + 1}` }),
      flags: i % 3 === 0 ? ['\\Seen'] : []
    })))
    store = await createMailStore({ user, password, config: { imap: { connect: sim.connect, timeout: 5000 } } })
  })
  afterAll(() => store?.close())

  it('fetches headers for thousands of scattered uids in batches with short command lines', async () => {
    const want = Array.from({ length: N / 2 }, (_, i) => N - 2 * i) // every even uid, newest first
    commands.length = 0
    const r = await store.fetchHeaders('INBOX.Big', want)
    expect(r.headers.map(h => h.uid)).toEqual(want)
    expect(r.headers[0].raw).toContain(`Message-ID: <n${N}@bm.test>`)
    expect(r.headers[0].raw).not.toContain('Body')
    const fetches = commands.filter(c => / UID FETCH /.test(c))
    expect(fetches).toHaveLength(Math.ceil(want.length / FETCH_BATCH))
    for (const c of fetches) {
      expect(c).toContain('BODY.PEEK[HEADER]')
      expect(c.length).toBeLessThan(8000)
    }
    // BODY.PEEK: nothing became \Seen.
    expect((await store.status('INBOX.Big')).unseen).toBe(N - N / 3)
  })

  it('counts and lists large results', async () => {
    const unseen = N - N / 3
    expect(await store.search('INBOX.Big', { unseen: true, countOnly: true })).toMatchObject({ uids: [], count: unseen })
    const all = await store.search('INBOX.Big', { unseen: true })
    expect(all.uids).toHaveLength(unseen)
    expect(new Set(all.uids).size).toBe(unseen)
    expect(await store.search('INBOX.Big', { since: '2027-01-01', countOnly: true })).toMatchObject({ count: 0 })
    expect((await store.search('INBOX.Big', { since: '2027-01-01' })).uids).toEqual([])
    expect((await store.search('INBOX.Big', { header: { name: 'Message-ID', value: '<n77@bm.test>' } })).uids).toEqual([77])
    // Day 1 of 300 holds uids 1, 301, 601, ... (8 messages).
    expect(await store.search('INBOX.Big', { since: '2026-01-01', before: '2026-01-02', countOnly: true })).toMatchObject({ count: N / 300 })
  })
})

describe('real MailStore contract on a server without ESEARCH', () => {
  const sim = createDovecotSim({ users: { [user]: password }, caps: NO_ESEARCH })
  const config = { imap: { connect: sim.connect, timeout: 5000, required: REQUIRED_NO_ESEARCH } }
  mailStoreSuite({ describe, it, expect, beforeAll, afterAll }, () => createMailStore({ user, password, config }), { timeout: 5000, ai: true })
})
