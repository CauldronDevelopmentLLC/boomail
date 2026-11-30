// IMAP client tests on hand-written Dovecot 2.4 transcripts.

import { describe, it, expect } from 'vitest'
import { ImapClient, parseThreads, parseUidSet, formatUidSet, parseEnvelope } from '../imap.js'
import { Parser } from '../tokenizer.js'
import { replay, S, C, CLOSE, splitAt } from './sockets.js'

const CAPS = 'IMAP4rev1 SASL-IR LOGIN-REFERRALS ID ENABLE IDLE SORT SORT=DISPLAY THREAD=REFERENCES THREAD=REFS THREAD=ORDEREDSUBJECT ' +
  'MULTIAPPEND URL-PARTIAL CATENATE UNSELECT CHILDREN NAMESPACE UIDPLUS LIST-EXTENDED I18NLEVEL=1 CONDSTORE QRESYNC ESEARCH ' +
  'ESORT SEARCHRES WITHIN CONTEXT=SEARCH LIST-STATUS BINARY MOVE SNIPPET=FUZZY PREVIEW=FUZZY PREVIEW STATUS=SIZE SAVEDATE ' +
  'LITERAL+ NOTIFY SPECIAL-USE'

const login = [
  S('* OK [CAPABILITY IMAP4rev1 SASL-IR LOGIN-REFERRALS ID ENABLE IDLE LITERAL+ AUTH=PLAIN] Dovecot ready.'),
  C('A1 LOGIN test@example.com "pa ss"'),
  S(`A1 OK [CAPABILITY ${CAPS}] Logged in`)
]

function client(script, opts = {}) {
  let sock
  const imap = new ImapClient({
    user: 'test@example.com', password: 'pa ss', timeout: 2000,
    connect: () => (sock = replay(script, opts)),
    ...opts.client
  })
  return { imap, state: () => sock.state }
}

describe('ImapClient on transcripts', () => {
  it('logs in and checks capabilities', async () => {
    const { imap, state } = client([...login, C('A2 LOGOUT'), S('* BYE Logging out'), S('A2 OK Logout completed.'), CLOSE])
    await imap.connect()
    expect(imap.caps.has('THREAD=REFERENCES')).toBe(true)
    await imap.logout()
    expect(state().errors).toEqual([])
    expect(state().done).toBe(true)
  })

  it('fails clearly when a capability is missing', async () => {
    const { imap } = client([
      S('* OK [CAPABILITY IMAP4rev1 LITERAL+] Old server ready.'),
      C('A1 LOGIN test@example.com "pa ss"'),
      S('A1 OK [CAPABILITY IMAP4rev1 LITERAL+ IDLE UIDPLUS] Logged in')
    ])
    await expect(imap.connect()).rejects.toMatchObject({ code: 'SERVER_CAPABILITY', message: expect.stringContaining('MOVE') })
  })

  it('maps a wrong password to AUTH_FAILED', async () => {
    const { imap } = client([
      S('* OK [CAPABILITY IMAP4rev1 LITERAL+] Dovecot ready.'),
      C('A1 LOGIN test@example.com "pa ss"'),
      S('A1 NO [AUTHENTICATIONFAILED] Authentication failed.')
    ])
    await expect(imap.connect()).rejects.toMatchObject({ code: 'AUTH_FAILED' })
  })

  it('lists folders with status and decodes modified UTF-7', async () => {
    const { imap, state } = client([
      ...login,
      C('A2 NAMESPACE'),
      S('* NAMESPACE (("INBOX." ".")) NIL NIL'),
      S('A2 OK Namespace completed.'),
      C('A3 LIST "" "*" RETURN (SUBSCRIBED STATUS (MESSAGES UNSEEN SIZE))'),
      S('* LIST (\\HasChildren \\Subscribed) "." INBOX'),
      S('* STATUS INBOX (MESSAGES 12 UNSEEN 2 SIZE 40960)'),
      S('* LIST (\\HasNoChildren \\Subscribed \\Sent) "." INBOX.Sent'),
      S('* STATUS INBOX.Sent (MESSAGES 3 UNSEEN 0 SIZE 1200)'),
      S('* LIST (\\HasNoChildren) "." "INBOX.Gr&APw-&AN8-e"'),
      S('* STATUS "INBOX.Gr&APw-&AN8-e" (MESSAGES 0 UNSEEN 0 SIZE 0)'),
      S('* LIST (\\Noselect \\HasChildren) "." INBOX.Lists'),
      S('A3 OK List completed (0.001 + 0.000 secs).')
    ])
    await imap.connect()
    expect(await imap.namespace()).toEqual({ prefix: 'INBOX.', delimiter: '.' })
    const rows = await imap.list({ status: ['MESSAGES', 'UNSEEN', 'SIZE'] })
    expect(rows.map(r => r.path)).toEqual(['INBOX', 'INBOX.Sent', 'INBOX.Grüße', 'INBOX.Lists'])
    expect(rows[0]).toMatchObject({ subscribed: true, status: { messages: 12, unseen: 2, size: 40960 } })
    expect(rows[2].subscribed).toBe(false)
    expect(rows[3].flags.has('\\noselect')).toBe(true)
    expect(rows[3].status).toBe(null)
    expect(state().errors).toEqual([])
  })

  it('selects, sorts, threads and fetches envelopes', async () => {
    const { imap, state } = client([
      ...login,
      C('A2 SELECT INBOX'),
      S('* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft $Forwarded $MDNSent)'),
      S('* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft $Forwarded $MDNSent \\*)] Flags permitted.'),
      S('* 3 EXISTS'),
      S('* 0 RECENT'),
      S('* OK [UIDVALIDITY 1730000000] UIDs valid'),
      S('* OK [UIDNEXT 8] Predicted next UID'),
      S('* OK [HIGHESTMODSEQ 12] Highest'),
      S('A2 OK [READ-WRITE] Select completed (0.001 + 0.000 secs).'),
      C('A3 UID SORT (REVERSE DATE) UTF-8 ALL'),
      S('* SORT 7 5 4'),
      S('A3 OK Sort completed (0.001 + 0.000 secs).'),
      C('A4 UID THREAD REFERENCES UTF-8 ALL'),
      S('* THREAD (4 5)(7)'),
      S('A4 OK Thread completed (0.001 + 0.000 secs).'),
      C('A5 UID FETCH 4:5,7 (UID FLAGS ENVELOPE RFC822.SIZE INTERNALDATE)'),
      S('* 1 FETCH (UID 4 FLAGS (\\Seen $Forwarded) RFC822.SIZE 1520 INTERNALDATE "01-Nov-2026 10:00:05 +0000" ' +
        'ENVELOPE ("Sun, 01 Nov 2026 10:00:00 +0000" "=?UTF-8?Q?Gr=C3=BC=C3=9Fe?= from Ann" ' +
        '(("=?ISO-8859-1?Q?Ann_M=FCller?=" NIL "ann" "example.com")) (("Ann" NIL "ann" "example.com")) NIL ' +
        '((NIL NIL "test" "example.com")("Bo, Jr." NIL "bo" "example.com")) ' +
        '((NIL NIL "friends" NIL)("Cy" NIL "cy" "example.com")(NIL NIL NIL NIL)) NIL NIL "<a@bm.test>"))'),
      S(Buffer.from('* 2 FETCH (UID 5 FLAGS () RFC822.SIZE 900 INTERNALDATE "02-Nov-2026 10:00:00 +0000" ENVELOPE (NIL {11}\r\nRe: Gr\xc3\xbc\xc3\x9fe NIL NIL NIL NIL NIL NIL "<a@bm.test>" "<c@bm.test>"))\r\n', 'latin1')),
      S('* 3 FETCH (UID 7 FLAGS (\\Flagged) RFC822.SIZE 3000 INTERNALDATE " 3-Nov-2026 10:00:00 +0000" ENVELOPE (NIL NIL NIL NIL NIL NIL NIL NIL NIL NIL))'),
      S('A5 OK Fetch completed (0.001 + 0.000 secs).')
    ])
    await imap.connect()
    const info = await imap.select('INBOX')
    expect(info).toMatchObject({ exists: 3, uidValidity: 1730000000, uidNext: 8 })
    expect(await imap.select('INBOX')).toBe(info) // already open: no command
    expect(await imap.sort(['REVERSE', 'DATE'])).toEqual([7, 5, 4])
    expect(await imap.thread()).toEqual([
      { uid: 4, children: [{ uid: 5, children: [] }] },
      { uid: 7, children: [] }
    ])
    const rows = await imap.fetch([7, 5, 4], ['UID', 'FLAGS', 'ENVELOPE', 'RFC822.SIZE', 'INTERNALDATE'])
    expect(rows.map(r => r.uid)).toEqual([4, 5, 7])
    expect(rows[0].envelope).toMatchObject({
      subject: 'Grüße from Ann',
      from: [{ name: 'Ann Müller', address: 'ann@example.com' }],
      to: [{ name: '', address: 'test@example.com' }, { name: 'Bo, Jr.', address: 'bo@example.com' }],
      cc: [{ name: 'Cy', address: 'cy@example.com' }],
      messageId: '<a@bm.test>'
    })
    expect(rows[0].flags).toEqual(['\\Seen', '$Forwarded'])
    expect(rows[1].envelope.subject).toBe('Re: Grüße')
    expect(rows[1].envelope.inReplyTo).toBe('<a@bm.test>')
    expect(rows[2].internalDate).toBe(' 3-Nov-2026 10:00:00 +0000')
    expect(state().errors).toEqual([])
  })

  it('appends with LITERAL+, copies and moves with COPYUID, searches with ESEARCH', async () => {
    const raw = 'Subject: hi\r\n\r\nGrüße\r\n'
    const n = Buffer.byteLength(raw)
    const { imap, state } = client([
      ...login,
      C(`A2 APPEND INBOX.Drafts (\\Seen \\Draft) "01-Nov-2026 10:00:00 +0000" {${n}+}\r\n${raw}`),
      S('A2 OK [APPENDUID 1730000001 44] Append completed.'),
      C('A3 SELECT INBOX'),
      S('* 3 EXISTS'),
      S('* OK [UIDVALIDITY 1730000000] UIDs valid'),
      S('A3 OK [READ-WRITE] Select completed.'),
      C('A4 UID COPY 4:5 INBOX.Old'),
      S('A4 OK [COPYUID 1730000002 4:5 10:11] Copy completed.'),
      C('A5 UID MOVE 7 INBOX.Trash'),
      S('* OK [COPYUID 1730000003 7 99] Moved UIDs.'),
      S('* 3 EXPUNGE'),
      S('A5 OK Move completed.'),
      C('A6 UID MOVE 8 INBOX.Nope'),
      S('A6 NO [TRYCREATE] Mailbox doesn\'t exist: INBOX.Nope'),
      C('A7 UID SEARCH RETURN (ALL) CHARSET UTF-8 SUBJECT {7+}'),
      C('Grüße'),
      S('* ESEARCH (TAG "A7") UID ALL 4:5,9'),
      S('A7 OK Search completed.'),
      C('A8 UID SEARCH RETURN (ALL) CHARSET UTF-8 FROM "nobody"'),
      S('* ESEARCH (TAG "A8") UID'),
      S('A8 OK Search completed.')
    ])
    await imap.connect()
    const expunged = []
    imap.on('expunge', s => expunged.push(s))
    expect(await imap.append('INBOX.Drafts', Buffer.from(raw), { flags: ['\\Seen', '\\Draft'], date: new Date('2026-11-01T10:00:00Z') }))
      .toEqual({ uidValidity: 1730000001, uid: 44 })
    await imap.select('INBOX')
    const c = await imap.copy([5, 4], 'INBOX.Old')
    expect([...c.map]).toEqual([[4, 10], [5, 11]])
    const m = await imap.move([7], 'INBOX.Trash')
    expect(m.map.get(7)).toBe(99)
    expect(expunged).toEqual([3])
    await expect(imap.move([8], 'INBOX.Nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const { quoted } = await import('../tokenizer.js')
    expect(await imap.search(['SUBJECT', quoted('Grüße')])).toEqual([4, 5, 9])
    expect(await imap.search(['FROM', quoted('nobody')])).toEqual([])
    expect(state().errors).toEqual([])
  })

  it('maps response codes to errors', async () => {
    const { imap } = client([
      ...login,
      C('A2 CREATE INBOX.a'),
      S('A2 NO [ALREADYEXISTS] Mailbox already exists'),
      C('A3 STATUS INBOX.b (MESSAGES UNSEEN UIDVALIDITY UIDNEXT)'),
      S('A3 NO [NONEXISTENT] Mailbox doesn\'t exist: INBOX.b'),
      C('A4 APPEND INBOX {3+}\r\nabc'),
      S('A4 NO [OVERQUOTA] Quota exceeded (mailbox for user is full)'),
      C('A5 NOOP'),
      S('A5 BAD Error in IMAP command NOOP: Unknown')
    ])
    await imap.connect()
    await expect(imap.create('INBOX.a')).rejects.toMatchObject({ code: 'FOLDER_EXISTS' })
    await expect(imap.status('INBOX.b')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(imap.append('INBOX', Buffer.from('abc'))).rejects.toMatchObject({ code: 'TOO_LARGE' })
    await expect(imap.run(['NOOP'])).rejects.toMatchObject({ code: 'MAIL_SERVER' })
  })

  it('runs IDLE and reports untagged events', async () => {
    const { imap, state } = client([
      ...login,
      C('A2 IDLE'),
      S('+ idling'),
      S('* 4 EXISTS'),
      S('* 2 FETCH (FLAGS (\\Seen))'),
      S('* 1 EXPUNGE'),
      C('DONE'),
      S('A2 OK Idle completed (0.001 + 1.000 secs).'),
      C('A3 NOOP'),
      S('A3 OK NOOP completed.')
    ])
    await imap.connect()
    const seen = []
    let h
    imap.on('exists', n => seen.push(['exists', n]))
    imap.on('fetch', f => seen.push(['fetch', f.seq, f.flags]))
    imap.on('expunge', n => seen.push(['expunge', n]))
    h = await imap.idle()
    // The events can arrive in the same read as "+ idling".
    while (seen.length < 3) await new Promise(r => setTimeout(r, 5))
    h.done()
    await h.finished
    await imap.run(['NOOP'])
    expect(seen).toEqual([['exists', 4], ['fetch', 2, ['\\Seen']], ['expunge', 1]])
    expect(state().errors).toEqual([])
  })

  it('rejects waiting commands when the server drops the connection', async () => {
    const { imap } = client([...login, C('A2 NOOP'), S('* BYE Server shutting down.'), CLOSE])
    await imap.connect()
    await expect(imap.run(['NOOP'])).rejects.toMatchObject({ code: 'MAIL_SERVER', message: expect.stringContaining('shutting down') })
    expect(imap.usable).toBe(false)
  })

  it('uses a synchronizing literal before LITERAL+ is known', async () => {
    const { imap, state } = client([
      S('* OK Dovecot ready.'),
      C('A1 LOGIN test@example.com {6}'),
      S('+ OK'),
      C('pässw'),
      S(`A1 OK [CAPABILITY ${CAPS}] Logged in`)
    ], { client: { password: 'pässw' } })
    await imap.connect()
    expect(state().errors).toEqual([])
  })
})

describe('ImapClient with split reads', () => {
  const body = 'From: Ann <ann@example.com>\r\nSubject: =?UTF-8?B?R3LDvMOfZQ==?=\r\n\r\nLine one\r\n.dot line\r\n'
  const head = 'Subject: =?UTF-8?B?R3LDvMOfZQ==?=\r\n\r\n'
  const fetchLine = Buffer.from(
    `* 1 FETCH (UID 4 FLAGS (\\Seen) BODY[] {${Buffer.byteLength(body)}}\r\n${body} BODY[HEADER.FIELDS (SUBJECT)] {${head.length}}\r\n${head})\r\n` +
    'A3 OK Fetch completed.\r\n')

  it('reads the same message at every split offset', async () => {
    for (let k = 1; k < fetchLine.length; k++) {
      const { imap, state } = client([
        ...login,
        C('A2 SELECT INBOX'), S('* 1 EXISTS'), S('* OK [UIDVALIDITY 9] ok'), S('A2 OK [READ-WRITE] Select completed.'),
        C('A3 UID FETCH 4 (UID FLAGS BODY.PEEK[] BODY.PEEK[HEADER.FIELDS (SUBJECT)])'),
        S(fetchLine)
      ], { split: splitAt(k) })
      await imap.connect()
      await imap.select('INBOX')
      const [f] = await imap.fetch([4], ['UID', 'FLAGS', 'BODY.PEEK[]', 'BODY.PEEK[HEADER.FIELDS (SUBJECT)]'])
      expect(f.sections[''].toString(), `split at ${k}`).toBe(body)
      expect(f.sections['HEADER.FIELDS (SUBJECT)'].toString()).toBe('Subject: =?UTF-8?B?R3LDvMOfZQ==?=\r\n\r\n')
      expect(state().errors).toEqual([])
    }
  }, 30000)
})

describe('IMAP helpers', () => {
  it('reads and writes uid sets', () => {
    expect(parseUidSet('1:3,7,10:9')).toEqual([1, 2, 3, 7, 9, 10])
    expect(formatUidSet([7, 1, 2, 3, 3, 9, 10])).toBe('1:3,7,9:10')
  })

  it('parses nested threads', () => {
    const p = new Parser(Buffer.from('(2)(3 6 (4 23)(44 7 96)) ((5)(8))'))
    expect(parseThreads(p.all())).toEqual([
      { uid: 2, children: [] },
      { uid: 3, children: [{ uid: 6, children: [
        { uid: 4, children: [{ uid: 23, children: [] }] },
        { uid: 44, children: [{ uid: 7, children: [{ uid: 96, children: [] }] }] }
      ] }] },
      { uid: null, children: [{ uid: 5, children: [] }, { uid: 8, children: [] }] }
    ])
  })

  it('parses an envelope with a missing host and groups', () => {
    const p = new Parser(Buffer.from('(NIL "x" ((NIL NIL "undisclosed-recipients" NIL)(NIL NIL NIL NIL)) NIL NIL ((NIL NIL "local" ".MISSING-HOST-NAME.")) NIL NIL NIL NIL)'))
    const e = parseEnvelope(p.token())
    expect(e.from).toEqual([])
    expect(e.to).toEqual([{ name: '', address: 'local' }])
  })
})
