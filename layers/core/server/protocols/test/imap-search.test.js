// Phase 4 (AI) IMAP pieces on Dovecot 2.4 transcripts: ESEARCH COUNT, the
// plain SEARCH fallback, literal-safe values and IMAP search dates.

import { describe, it, expect } from 'vitest'
import { ImapClient, REQUIRED_CAPABILITIES, parseEsearch, quoted } from '../imap.js'
import { encodeParts } from '../tokenizer.js'
import { formatSearchDate } from '../text.js'
import { replay, S, C } from './sockets.js'
import { DOVECOT_CAPS } from './dovecot-sim.js'

const NO_ESEARCH = DOVECOT_CAPS.split(' ').filter(x => x !== 'ESEARCH').join(' ')

function client(script, { caps = DOVECOT_CAPS, required = REQUIRED_CAPABILITIES } = {}) {
  let sock
  const imap = new ImapClient({
    user: 'test@example.com', password: 'secret', timeout: 2000, required,
    connect: () => (sock = replay([
      S('* OK [CAPABILITY IMAP4rev1 SASL-IR LOGIN-REFERRALS ID ENABLE IDLE LITERAL+ AUTH=PLAIN] Dovecot ready.'),
      C('A1 LOGIN test@example.com secret'),
      S(`A1 OK [CAPABILITY ${caps}] Logged in`),
      ...script
    ]))
  })
  return { imap, state: () => sock.state }
}

describe('parseEsearch', () => {
  it('reads ALL, COUNT, MIN and MAX with or without the tag', () => {
    expect(parseEsearch([['TAG', 'A5'], 'UID', 'ALL', '4:5,9'])).toEqual({ uid: true, all: [4, 5, 9] })
    expect(parseEsearch([['TAG', 'A6'], 'UID', 'COUNT', '0'])).toEqual({ uid: true, count: 0 })
    expect(parseEsearch(['UID', 'MIN', '3', 'MAX', '70', 'COUNT', '12'])).toEqual({ uid: true, min: 3, max: 70, count: 12 })
    expect(parseEsearch([['TAG', 'A7'], 'UID'])).toEqual({ uid: true })
  })

  it('expands a large compact set', () => {
    const r = parseEsearch([['TAG', 'A2'], 'UID', 'ALL', '1:5000,5002,6000:6999'])
    expect(r.all).toHaveLength(6001)
    expect(r.all.slice(4999, 5002)).toEqual([5000, 5002, 6000])
  })
})

describe('ImapClient count and search', () => {
  it('counts with ESEARCH RETURN (COUNT), sending values as quoted strings or literals', async () => {
    const evil = 'x"\r\nA9 DELETE INBOX'
    const n = Buffer.byteLength(evil)
    const { imap, state } = client([
      C('A2 SELECT INBOX'), S('* 3 EXISTS'), S('* OK [UIDVALIDITY 9] ok'), S('A2 OK [READ-WRITE] Select completed.'),
      C('A3 UID SEARCH RETURN (COUNT) CHARSET UTF-8 UNSEEN HEADER Message-ID "a\\"b\\\\c"'),
      S('* ESEARCH (TAG "A3") UID COUNT 2'),
      S('A3 OK Search completed (0.001 + 0.000 secs).'),
      C(`A4 UID SEARCH RETURN (COUNT) CHARSET UTF-8 SUBJECT {${n}+}\r\n${evil}`),
      S('* ESEARCH (TAG "A4") UID COUNT 0'),
      S('A4 OK Search completed (0.001 + 0.000 secs).')
    ])
    await imap.connect()
    await imap.select('INBOX')
    expect(await imap.count(['UNSEEN', 'HEADER', 'Message-ID', quoted('a"b\\c')])).toBe(2)
    expect(await imap.count(['SUBJECT', quoted(evil)])).toBe(0)
    expect(state().errors).toEqual([])
  })

  it('falls back to a plain UID SEARCH when ESEARCH is not advertised', async () => {
    const { imap, state } = client([
      C('A2 SELECT INBOX'), S('* 3 EXISTS'), S('* OK [UIDVALIDITY 9] ok'), S('A2 OK [READ-WRITE] Select completed.'),
      C('A3 UID SEARCH CHARSET UTF-8 UNSEEN'),
      S('* SEARCH 7 2 5'),
      S('A3 OK Search completed.'),
      C('A4 UID SEARCH CHARSET UTF-8 FLAGGED'),
      S('* SEARCH'),
      S('A4 OK Search completed.'),
      C('A5 UID SEARCH CHARSET UTF-8 ALL'),
      S('* SEARCH 1 2 3'),
      S('A5 OK Search completed.')
    ], { caps: NO_ESEARCH, required: REQUIRED_CAPABILITIES.filter(x => x !== 'ESEARCH') })
    await imap.connect()
    await imap.select('INBOX')
    expect(await imap.count(['UNSEEN'])).toBe(3)
    expect(await imap.count(['FLAGGED'])).toBe(0)
    expect(await imap.search(['ALL'])).toEqual([1, 2, 3])
    expect(state().errors).toEqual([])
  })

  it('reads an empty ESEARCH reply as no uids', async () => {
    const { imap, state } = client([
      C('A2 SELECT INBOX'), S('* 0 EXISTS'), S('* OK [UIDVALIDITY 9] ok'), S('A2 OK [READ-WRITE] Select completed.'),
      C('A3 UID SEARCH RETURN (ALL) CHARSET UTF-8 SENTSINCE 1-Jan-2030'),
      S('* ESEARCH (TAG "A3") UID'),
      S('A3 OK Search completed.')
    ])
    await imap.connect()
    await imap.select('INBOX')
    expect(await imap.search(['SENTSINCE', '1-Jan-2030'])).toEqual([])
    expect(state().errors).toEqual([])
  })
})

describe('quoting search values', () => {
  const line = parts => Buffer.concat(encodeParts(parts)).toString('utf8')

  it('quotes printable ASCII and escapes quote and backslash', () => {
    expect(line(['SUBJECT', quoted('say "hi" \\o/')])).toBe('SUBJECT "say \\"hi\\" \\\\o/"\r\n')
    expect(line(['SUBJECT', quoted('x) OR ALL (')])).toBe('SUBJECT "x) OR ALL ("\r\n')
    expect(line(['SUBJECT', quoted('')])).toBe('SUBJECT ""\r\n')
  })

  it('sends CR, LF, non-ASCII and long values as literals', () => {
    expect(line(['SUBJECT', quoted('a\r\nb')])).toBe('SUBJECT {4+}\r\na\r\nb\r\n')
    expect(line(['SUBJECT', quoted('Grüße')])).toBe('SUBJECT {7+}\r\nGrüße\r\n')
    expect(line(['BODY', quoted('y'.repeat(1000))])).toBe(`BODY {1000+}\r\n${'y'.repeat(1000)}\r\n`)
    // Without LITERAL+ the client waits for "+" before the literal.
    expect(encodeParts(['SUBJECT', quoted('a\r\nb')], { literalPlus: false }).map(String)).toEqual(['SUBJECT {4}\r\n', 'a\r\nb\r\n'])
  })
})

describe('formatSearchDate', () => {
  it('turns YYYY-MM-DD into an IMAP date', () => {
    expect(formatSearchDate('2026-11-02')).toBe('2-Nov-2026')
    expect(formatSearchDate('2026-01-31')).toBe('31-Jan-2026')
    expect(formatSearchDate('2026-12-01')).toBe('1-Dec-2026')
    expect(formatSearchDate('2024-02-29')).toBe('29-Feb-2024')
    expect(formatSearchDate('1999-09-09')).toBe('9-Sep-1999')
    expect(formatSearchDate('0099-03-04')).toBe('4-Mar-0099')
  })

  it('refuses days that do not exist and other formats', () => {
    for (const bad of ['2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-11-00', '0000-01-01',
      '2026-11-2', '26-11-02', '2026/11/02', '2026-11-02T00:00', ' 2026-11-02', '2026-11-02 OR ALL', '', null, undefined]) {
      expect(formatSearchDate(bad), String(bad)).toBe(null)
    }
  })
})
