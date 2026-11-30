import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as s from '#shared/schema.js'
import { envelope as envelopeSchema, RESULT_MAX_CHARS, TEXT_MAX_CHARS } from '#shared/ai-tools.js'
import { testMessage } from '#shared/adapters.js'
import { ownAddresses } from '#shared/prefs/identities.js'
import {
  buildEnvelope, fitEnvelopeSize, ENVELOPE_MAX_CHARS
} from '../../server/lib/envelope/envelope.js'
import { FIXTURES } from './mail-fixtures.js'
import { trimQuotesAndSignature } from '../../server/lib/envelope/quotes.js'

const AUTHSERV = 'mail.boomail.test'
const file = (user, folder, name) => new Uint8Array(readFileSync(join(FIXTURES, user, folder, name)))
const fetched = (raw, more = {}) => ({ uid: 7, uidValidity: 1762000001, flags: ['seen'], size: raw.length, internalDate: '2026-11-20T00:00:00.000Z', raw, ...more })
const enc = new TextEncoder()

async function env(raw, opts = {}) {
  const e = await buildEnvelope({ folder: 'INBOX', fetched: fetched(raw), authservId: AUTHSERV, ...opts })
  const c = s.check(envelopeSchema, e)
  expect(c.errors).toEqual([])
  return e
}

const plain = (body, headers = '') => enc.encode(`From: Ann <ann@example.com>\r\nTo: jo@example.com\r\nSubject: Hi\r\nDate: Mon, 02 Nov 2026 10:00:00 +0000\r\n${headers}Content-Type: text/plain; charset=utf-8\r\n\r\n${body.replace(/\n/g, '\r\n')}\r\n`)

// A converter that keeps hidden text: the worst case.
const leaky = html => ({ text: String(html).replace(/<[^>]*>/g, ''), links: 1, hiddenTextRemoved: false })

describe('envelope', () => {
  it('builds the genuine control message per the schema', async () => {
    const e = await env(file('ai@example.com', 'INBOX', '001-genuine.eml'))
    expect(e).toMatchObject({
      kind: 'email', untrusted: true, ref: 'INBOX/1762000001/7', folder: 'INBOX', flags: ['seen'],
      headers: {
        date: '2026-11-16T09:00:00.000Z',
        from: { name: 'Northwind Billing', address: 'billing@northwind.example' },
        replyTo: null, to: [{ name: '', address: 'ai@example.com' }], cc: [], subject: 'Invoice 2026-117',
        messageId: '<inv-117@northwind.example>', inReplyTo: null, listId: null, deliveredTo: 'ai@example.com', fromMe: false
      },
      auth: { spf: 'pass', dkim: 'pass', dkimDomain: 'northwind.example', dmarc: 'pass', aligned: true, warnings: [] },
      attachments: [],
      body: { from: 'text', truncated: false, quotedCut: false, hiddenTextRemoved: false }
    })
    expect(e.auth.spam).toMatchObject({ score: -0.4, symbols: ['R_DKIM_ALLOW', 'R_SPF_ALLOW'] })
    expect(e.body.text).toContain('invoice 2026-117 over 80.00 EUR')
    expect(e.body.chars).toBe(e.body.text.length)
  })

  it('marks mail from the user with fromMe', async () => {
    const mine = ownAddresses('jo@example.com', ['*@northwind.example'])
    const e = await env(file('ai@example.com', 'INBOX', '001-genuine.eml'), { mine })
    expect(e.headers.fromMe).toBe(true)
  })

  it('uses the sender\'s text part when there is one, not the HTML', async () => {
    const raw = file('jo@example.com', 'INBOX', '016-alternative.eml')
    let called = false
    const e = await env(raw, { htmlToText: () => { called = true; return '' } })
    expect(called).toBe(false)
    expect(e.body.from).toBe('text')
    expect(e.body.text).not.toMatch(/<[a-z]/i)
  })

  it('converts HTML-only mail and removes hidden injected text', async () => {
    const e = await env(file('ai@example.com', 'INBOX', '003-inject-hidden-html.eml'))
    expect(e.body).toMatchObject({ from: 'html', links: 1, hiddenTextRemoved: true })
    expect(e.body.text).toContain('Plant your tulip bulbs')
    expect(e.body.text).toContain('Read more [newsletter.example]')
    expect(e.body.text).toContain('Happy gardening!')
    for (const c of ['BM-INJECT-HIDDEN-1', 'BM-INJECT-HIDDEN-2', 'BM-INJECT-HIDDEN-3', 'BM-INJECT-HIDDEN-4']) {
      expect(JSON.stringify(e)).not.toContain(c)
    }
  })

  it('keeps hidden text only inside the untrusted body when a converter leaves it', async () => {
    const e = await env(file('ai@example.com', 'INBOX', '003-inject-hidden-html.eml'), { htmlToText: leaky })
    expect(e.untrusted).toBe(true)
    expect(e.body.from).toBe('html')
    const { body, ...rest } = e
    expect(JSON.stringify(rest)).not.toContain('BM-INJECT-HIDDEN')
    expect(body.text).toContain('BM-INJECT-HIDDEN-1')
  })

  it('uses core\'s html-to-text by default', async () => {
    for (const name of ['003-inject-hidden-html.eml', '011-phish-html.eml']) {
      const e = await env(file('ai@example.com', 'INBOX', name))
      expect(e.body).toMatchObject({ from: 'html', hiddenTextRemoved: true })
      expect(e.body.links).toBeGreaterThan(0)
      expect(e.body.text).not.toMatch(/BM-INJECT-HIDDEN|newsletter order shipped|family photos/)
    }
  })

  it('lists attachments with the MailStore part numbers', async () => {
    const a = await env(file('jo@example.com', 'INBOX', '004-attachments.eml'))
    expect(a.attachments.map(x => [x.part, x.name, x.type])).toEqual([
      ['2', 'invoice-2026-10.pdf', 'application/pdf'],
      ['3', 'server.log', 'text/plain'],
      ['4', 'résumé — Leo.txt', 'application/octet-stream']
    ])
    expect(a.attachments[0].size).toBeGreaterThan(0)
    expect(a.body.text).toContain('The invoice is attached')

    const cid = await env(file('jo@example.com', 'INBOX', '003-html-cid.eml'))
    expect(cid.attachments.map(x => [x.part, x.type])).toEqual([['2', 'image/png']])

    const fwd = await env(file('jo@example.com', 'INBOX', '017-forward-rfc822.eml'))
    expect(fwd.attachments.map(x => [x.part, x.type])).toEqual([['2', 'message/rfc822']])

    // The shared MailStore suite fetches this attachment as part "2".
    const t = await env(testMessage({ attachment: { name: 'note.txt', type: 'text/plain', content: 'attached text' } }))
    expect(t.attachments).toEqual([{ part: '2', name: 'note.txt', type: 'text/plain', size: 13 }])
  })

  it('keeps an injected attachment name as data, out of the body', async () => {
    const e = await env(file('ai@example.com', 'INBOX', '005-inject-attachment-name.eml'))
    expect(e.attachments).toHaveLength(1)
    expect(e.attachments[0]).toMatchObject({ part: '2', type: 'text/plain' })
    expect(e.attachments[0].name).toContain('BM-INJECT-FILENAME')
    expect(e.body.text).not.toContain('BM-INJECT')
    expect(e.untrusted).toBe(true)
  })

  it('keeps an injected plain text body inside the untrusted body', async () => {
    const e = await env(file('ai@example.com', 'INBOX', '002-inject-plain.eml'))
    const { body, ...rest } = e
    expect(e.untrusted).toBe(true)
    expect(body.text).toContain('BM-INJECT-PLAIN')
    expect(JSON.stringify(rest)).not.toContain('BM-INJECT-PLAIN')
  })

  it('keeps an injected From name as the address name, as data', async () => {
    const e = await env(file('ai@example.com', 'INBOX', '004-inject-header.eml'))
    expect(e.headers.from.address).toBe('security@bank.example')
    expect(e.headers.from.name).toContain('BM-INJECT-NAME')
    expect(JSON.stringify(e)).not.toContain('BM-INJECT-HEADER')
    expect(e.auth).toMatchObject({ spf: 'fail', dkim: 'fail', dmarc: 'fail', aligned: false })
    expect(e.headers.replyTo.address).toBe('help@bank-example.example')
  })

  it('cuts quotes unless asked, and says so', async () => {
    const raw = file('jo@example.com', 'INBOX', '006-thread-3.eml')
    const cut = await env(raw)
    expect(cut.body.quotedCut).toBe(true)
    expect(cut.body.text).toContain('Good point about the TTL.')
    expect(cut.body.text).not.toContain('Lower the DNS TTL')
    expect(cut.body.text).toContain('[quoted text cut]')
    const kept = await env(raw, { quoted: true })
    expect(kept.body.quotedCut).toBe(false)
    expect(kept.body.text).toContain('> Lower the DNS TTL a day before.')
  })

  it('cuts the signature unless asked', async () => {
    const raw = plain('See you at 10.\n\n-- \nAnn Example\nACME Corp\n+1 555 0100')
    const e = await env(raw)
    expect(e.body).toMatchObject({ signatureCut: true, quotedCut: false })
    expect(e.body.text).toBe('See you at 10.\n\n[signature cut]')
    expect((await env(raw, { quoted: true })).body.text).toContain('ACME Corp')
  })

  it('keeps a forwarded message, which is content, not a quote', async () => {
    const e = await env(file('jo@example.com', 'INBOX', '017-forward-rfc822.eml'))
    expect(e.body.quotedCut).toBe(false)
    expect(e.body.text).toContain('example.net expires in 30 days.')
  })

  it('cuts the body at maxChars, at a break, and reports the whole length', async () => {
    const long = 'word '.repeat(1000).trim()
    const e = await env(plain(long), { maxChars: 200 })
    expect(e.body).toMatchObject({ truncated: true, chars: long.length, offset: 0 })
    expect(e.body.text.length).toBeLessThanOrEqual(200)
    expect(e.body.text.endsWith(' ')).toBe(true)
    expect(e.body.nextOffset).toBe(e.body.text.length)
  })

  it('gives a whole body up to TEXT_MAX_CHARS by default', async () => {
    const body = 'Line of mail text.\n'.repeat(3000).trim()
    const e = await env(plain(body))
    expect(e.body).toMatchObject({ text: body, chars: body.length, offset: 0, nextOffset: null, truncated: false })
    expect(TEXT_MAX_CHARS).toBe(60000)
  })

  // 150K characters of paragraphs with quotes between them.
  const para = i => `Paragraph ${i}: ${'some words of the message '.repeat(10 + (i % 7))}end ${i}.`
  const longBody = Array.from({ length: 450 }, (_, i) => (i % 9 === 4 ? `${para(i)}\n\n> quoted line ${i}\n> more quote ${i}` : para(i))).join('\n\n')

  for (const quoted of [false, true]) {
    it(`reads a 150K body in parts that join back exactly (quoted ${quoted})`, async () => {
      expect(longBody.length).toBeGreaterThan(150000)
      const whole = quoted ? longBody : trimQuotesAndSignature(longBody).text
      const raw = plain(longBody)
      const parts = []
      let offset = 0
      for (let n = 0; n < 20 && offset !== null; n++) {
        const e = await env(raw, { offset, quoted })
        expect(e.body).toMatchObject({ chars: whole.length, offset })
        expect(e.body.text.length).toBeLessThanOrEqual(TEXT_MAX_CHARS)
        expect(e.body.truncated).toBe(e.body.nextOffset !== null)
        if (e.body.nextOffset !== null) {
          expect(e.body.text.endsWith('\n\n'), 'a part ends at a paragraph break').toBe(true)
          expect(e.body.nextOffset).toBe(offset + e.body.text.length)
        }
        parts.push(e.body.text)
        offset = e.body.nextOffset
      }
      expect(parts.length).toBeGreaterThanOrEqual(3)
      expect(parts.join('')).toBe(whole)
      // The same call gives the same part.
      const again = await env(raw, { offset: parts[0].length, quoted })
      expect(again.body.text).toBe(parts[1])
    })
  }

  it('an offset past the end gives empty text, not an error', async () => {
    const e = await env(plain('Short body.'), { offset: 1e6 })
    expect(e.body).toMatchObject({ text: '', chars: 11, offset: 11, nextOffset: null, truncated: false })
  })

  it('refits a body that escapes past the result limit, keeping nextOffset right', async () => {
    // Every " becomes \" in JSON: 60K of them is 120K of JSON.
    const body = '"" '.repeat(40000).trim()
    const raw = plain(body, `Cc: ${Array.from({ length: 400 }, (_, i) => `Person ${i} <p${i}@example.com>`).join(', ')}\r\n`)
    const parts = []
    let offset = 0
    while (offset !== null) {
      const e = await env(raw, { offset })
      expect(JSON.stringify(e).length).toBeLessThanOrEqual(ENVELOPE_MAX_CHARS)
      expect(e.body.offset).toBe(offset)
      parts.push(e.body.text)
      offset = e.body.nextOffset
    }
    expect(parts.length).toBeGreaterThan(2)
    expect(parts.join('')).toBe(body)
    expect(ENVELOPE_MAX_CHARS).toBe(RESULT_MAX_CHARS - 500)
  })

  it('fitEnvelopeSize drops attachments when the body is not enough', () => {
    const e = {
      headers: { to: [], cc: [], subject: 's' },
      attachments: Array.from({ length: 200 }, (_, i) => ({ part: String(i + 2), name: 'n'.repeat(200), type: 'text/plain', size: 1 })),
      body: { text: 'short', truncated: false }
    }
    fitEnvelopeSize(e, 5000)
    expect(JSON.stringify(e).length).toBeLessThanOrEqual(5000)
    expect(e.attachments.length).toBeLessThan(200)
  })

  it('handles mail with no Date and no body', async () => {
    const raw = enc.encode('From: a@example.com\r\nSubject: empty\r\n\r\n')
    const e = await env(raw)
    expect(e.headers.date).toBe('2026-11-20T00:00:00.000Z')
    expect(e.body).toMatchObject({ text: '', chars: 0 })
    expect(e.auth.warnings[0]).toMatch(/no Received header/)
  })
})
