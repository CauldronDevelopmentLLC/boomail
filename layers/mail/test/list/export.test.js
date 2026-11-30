// The mbox writer and POST /api/messages/export.
import { describe, it, expect, beforeAll } from 'vitest'
import { gunzipSync } from 'node:zlib'
import { callRoute, setServerStubs } from '#test/contract.js'
import { exportMessages } from '#shared/api/mail.js'
import { fromLine, mboxEntry, batches, exportName } from '../../server/api/messages/-mbox.js'

const enc = s => new TextEncoder().encode(s)
const FLAGS = { seen: false, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }
const row = uid => ({ uid, from: [], to: [], cc: [], subject: '', date: '2026-11-03T09:05:07Z', size: 0, flags: FLAGS, depth: 0 })
const latin1 = b => Buffer.from(b).toString('latin1')

describe('mbox', () => {
  it('writes an asctime From line in UTC', () => {
    expect(fromLine('2026-11-03T09:05:07Z')).toBe('From MAILER-DAEMON Tue Nov  3 09:05:07 2026\n')
    expect(fromLine('2026-11-24T23:59:59-01:00')).toBe('From MAILER-DAEMON Wed Nov 25 00:59:59 2026\n')
    expect(fromLine('not a date')).toBe('From MAILER-DAEMON Thu Jan  1 00:00:00 1970\n')
  })

  it('uses LF, quotes From lines mboxrd style and ends with a blank line', () => {
    const raw = enc('Subject: Hi\r\n\r\nFrom here\r\n>From there\r\n>>From: x\r\n From not\r\nFromage\r\nend')
    expect(latin1(mboxEntry(raw, '2026-11-03T09:05:07Z'))).toBe(
      'From MAILER-DAEMON Tue Nov  3 09:05:07 2026\n' +
      'Subject: Hi\n\n>From here\n>>From there\n>>From: x\n From not\nFromage\nend\n\n'
    )
  })

  it('keeps 8-bit bytes as they were', () => {
    const raw = new Uint8Array([...enc('Subject: x\r\n\r\n'), 0xe9, 0xff, 0x80, 0x0d, 0x0a])
    const out = mboxEntry(raw, '2026-01-01T00:00:00Z')
    const body = out.subarray(out.indexOf(0x0a) + 1)
    expect([...body]).toEqual([...enc('Subject: x\n\n'), 0xe9, 0xff, 0x80, 0x0a, 0x0a])
  })

  it('batches by count and bytes', () => {
    const rows = n => Array.from({ length: n }, (_, i) => ({ uid: i + 1, size: 10 }))
    expect(batches(rows(120)).map(b => b.length)).toEqual([50, 50, 20])
    expect(batches([{ uid: 1, size: 5 }, { uid: 2, size: 30 }, { uid: 3, size: 5 }, { uid: 4, size: 5 }], { maxBytes: 20 }))
      .toEqual([[1], [2], [3, 4]])
    expect(batches([])).toEqual([])
  })

  it('names the file by date', () => {
    expect(exportName(new Date(2026, 0, 5))).toBe('boomail-20260105.mbox.gz')
  })
})

describe('POST /api/messages/export', () => {
  let route
  beforeAll(async () => {
    setServerStubs()
    route = (await import('../../server/api/messages/export.post.js')).default
  })

  const MSGS = {
    INBOX: { 1: 'Subject: One\r\n\r\nFrom me\r\n', 2: 'Subject: Two\r\n\r\nHi\r\n' },
    Sent: { 7: 'Subject: Seven\r\n\r\nBye\r\n' }
  }

  function store({ size } = {}) {
    const calls = []
    setServerStubs({
      mailStore: {
        async summaries(folder, uids) {
          calls.push(['summaries', folder, uids])
          const have = MSGS[folder] || {}
          const messages = uids.filter(u => have[u]).map(u => ({ ...row(u), size: size ?? have[u].length }))
          return { uidValidity: 1, messages }
        },
        async fetchSources(folder, uids) {
          calls.push(['fetchSources', folder, uids])
          const messages = uids.map(u => ({ uid: u, internalDate: '2026-11-03T09:05:07Z', raw: enc(MSGS[folder][u]) }))
          return { uidValidity: 1, messages }
        }
      }
    })
    return calls
  }

  it('sends the messages as one gzipped mbox, in the order asked', async () => {
    const calls = store()
    const res = await callRoute(exportMessages, route, {
      body: { folders: [{ folder: 'INBOX', uids: [2, 1, 99] }, { folder: 'Sent', uids: [7] }, { folder: 'INBOX', uids: [2] }] }
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/gzip')
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="boomail-\d{8}\.mbox\.gz"$/)
    const text = gunzipSync(res.body).toString('latin1')
    const from = 'From MAILER-DAEMON Tue Nov  3 09:05:07 2026\n'
    expect(text).toBe(
      `${from}Subject: Two\n\nHi\n\n` +
      `${from}Subject: One\n\n>From me\n\n` +
      `${from}Subject: Seven\n\nBye\n\n`
    )
    expect(calls).toEqual([
      ['summaries', 'INBOX', [2, 1, 99]],
      ['summaries', 'Sent', [7]],
      ['fetchSources', 'INBOX', [2, 1]],
      ['fetchSources', 'Sent', [7]]
    ])
  })

  it('refuses more than the size limit before it fetches any mail', async () => {
    const calls = store({ size: 300 * 1024 * 1024 })
    const res = await callRoute(exportMessages, route, { body: { folders: [{ folder: 'INBOX', uids: [1, 2] }] } })
    expect(res.status).toBe(413)
    expect(res.body.error.code).toBe('TOO_LARGE')
    expect(calls.some(c => c[0] === 'fetchSources')).toBe(false)
  })

  it('refuses more than 1000 messages', async () => {
    store()
    const uids = Array.from({ length: 600 }, (_, i) => i + 1)
    const res = await callRoute(exportMessages, route, { body: { folders: [{ folder: 'INBOX', uids }, { folder: 'Sent', uids }] } })
    expect(res.status).toBe(413)
  })

  it('answers NOT_FOUND when none of the messages exist', async () => {
    store()
    const res = await callRoute(exportMessages, route, { body: { folders: [{ folder: 'INBOX', uids: [99] }] } })
    expect(res.status).toBe(404)
  })
})
