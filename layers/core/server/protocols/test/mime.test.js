// MIME builder tests. Every built message is parsed back with postal-mime.

import { describe, it, expect } from 'vitest'
import { Readable } from 'node:stream'
import PostalMime from 'postal-mime'
import {
  buildMessage, buildReadReceipt, messageStream, formatAddress, encodeText, encodeQuotedPrintable, mimeParam, formatDate, foldHeader
} from '../mime.js'

const parse = raw => PostalMime.parse(raw)
const text = raw => new TextDecoder().decode(raw)
const lines = raw => text(raw).split('\r\n')

function checkLines(raw) {
  const t = text(raw)
  expect(t.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/) // CRLF only
  for (const l of lines(raw)) expect(l.length, l.slice(0, 40)).toBeLessThanOrEqual(998)
}

describe('buildMessage', () => {
  it('writes a plain ASCII message', async () => {
    const { raw, messageId, envelope } = await buildMessage({
      from: 'Ann Example <ann@example.com>', to: ['bo@example.com'], cc: [{ name: 'Cy', address: 'cy@example.com' }],
      bcc: ['hidden@example.com'], subject: 'Hello', text: 'Hi Bo.\n.Dot line\n', date: new Date('2026-11-01T10:00:00Z')
    })
    checkLines(raw)
    expect(text(raw)).toContain('Date: Sun, 01 Nov 2026 10:00:00 +0000\r\n')
    expect(text(raw)).toContain('Content-Transfer-Encoding: 7bit')
    expect(text(raw)).not.toContain('hidden@')
    expect(messageId).toMatch(/^<[^@<>]+@example\.com>$/)
    expect(envelope).toEqual({ from: 'ann@example.com', to: ['bo@example.com', 'cy@example.com', 'hidden@example.com'] })
    const p = await parse(raw)
    expect(p.from).toMatchObject({ name: 'Ann Example', address: 'ann@example.com' })
    expect(p.to).toEqual([{ name: '', address: 'bo@example.com' }])
    expect(p.cc).toEqual([{ name: 'Cy', address: 'cy@example.com' }])
    expect(p.subject).toBe('Hello')
    expect(p.messageId).toBe(messageId)
    expect(p.text).toBe('Hi Bo.\n.Dot line\n')
  })

  it('encodes UTF-8 headers, names and body', async () => {
    const subject = 'Grüße aus Köln — ' + 'ein sehr langer Betreff mit Umlauten äöü '.repeat(4)
    const body = 'Hallo Jürgen,\n\nviele Grüße. Eine Zeile mit = und Leerzeichen am Ende   \n' + 'x'.repeat(200) + '\n'
    const { raw } = await buildMessage({
      from: { name: 'Jürgen Müller', address: 'j@example.com' }, to: ['"Smith, Bo" <bo@example.com>', { name: 'Ann (work)', address: 'ann@example.com' }],
      subject, text: body, replyTo: 'r@example.com'
    })
    checkLines(raw)
    expect(text(raw)).toMatch(/^Subject: =\?UTF-8\?B\?/m)
    expect(text(raw)).toContain('Content-Transfer-Encoding: quoted-printable')
    const p = await parse(raw)
    expect(p.subject).toBe(subject.trim() === subject ? subject : subject)
    expect(p.from).toMatchObject({ name: 'Jürgen Müller', address: 'j@example.com' })
    expect(p.to).toEqual([{ name: 'Smith, Bo', address: 'bo@example.com' }, { name: 'Ann (work)', address: 'ann@example.com' }])
    expect(p.replyTo).toEqual([{ name: '', address: 'r@example.com' }])
    expect(p.text).toBe(body)
  })

  it('uses base64 for mostly non-ASCII text', async () => {
    const body = 'Привет, как дела? Всё хорошо.\n'
    const { raw } = await buildMessage({ from: 'a@example.com', to: 'b@example.com', subject: 'Привет', text: body })
    expect(text(raw)).toContain('Content-Transfer-Encoding: base64')
    const p = await parse(raw)
    expect(p.text).toBe(body)
    expect(p.subject).toBe('Привет')
  })

  it('writes reply headers, priority and a receipt request', async () => {
    const refs = Array.from({ length: 12 }, (_, i) => `<ref${i}.abcdefghij@example.com>`)
    const { raw } = await buildMessage({
      from: 'a@example.com', to: 'b@example.com', subject: 'Re: x', text: 'ok',
      inReplyTo: '<ref11.abcdefghij@example.com>', references: refs, priority: 'high', receiptTo: 'Ann <a@example.com>'
    })
    checkLines(raw)
    for (const l of lines(raw)) if (!l.startsWith('Message-ID')) expect(l.length).toBeLessThanOrEqual(78)
    const p = await parse(raw)
    expect(p.inReplyTo).toBe('<ref11.abcdefghij@example.com>')
    expect(p.references.split(/\s+/)).toEqual(refs)
    const h = Object.fromEntries(p.headers.map(x => [x.key, x.value]))
    expect(h['x-priority']).toBe('1 (Highest)')
    expect(h.importance).toBe('high')
    expect(h['disposition-notification-to']).toBe('Ann <a@example.com>')
  })

  it('attaches files with RFC 2231 names, a stream and a forwarded message', async () => {
    const bin = new Uint8Array(5000).map((_, i) => (i * 7) % 256)
    const big = Buffer.alloc(300000, 'abcdefghij')
    const original = new TextEncoder().encode('From: c@example.com\r\nSubject: Orig\r\n\r\nOriginal body.\r\n')
    const { raw } = await buildMessage({
      from: 'a@example.com', to: 'b@example.com', subject: 'Files', text: 'See attached.',
      attachments: [
        { filename: 'report.pdf', contentType: 'application/pdf', data: bin },
        { filename: 'Übersicht für das Jahr 2026 — sehr langer Dateiname.txt', contentType: 'text/plain', data: new TextEncoder().encode('Grüße') },
        { filename: 'big.bin', contentType: 'bad type', data: Readable.from([big.subarray(0, 1000), big.subarray(1000, 1001), big.subarray(1001)]) }
      ],
      messages: [{ raw: original, filename: 'Orig.eml' }]
    })
    checkLines(raw)
    for (const l of lines(raw)) expect(l.length).toBeLessThanOrEqual(998)
    expect(text(raw)).toContain("filename*0*=UTF-8''")
    const p = await parse(raw, { })
    expect(p.text.trim()).toBe('See attached.')
    expect(p.attachments.map(a => a.filename)).toEqual(['report.pdf', 'Übersicht für das Jahr 2026 — sehr langer Dateiname.txt', 'big.bin', 'Orig.eml'])
    expect(new Uint8Array(p.attachments[0].content)).toEqual(bin)
    expect(new TextDecoder().decode(p.attachments[1].content)).toBe('Grüße')
    expect(p.attachments[2].mimeType).toBe('application/octet-stream')
    expect(Buffer.from(p.attachments[2].content).equals(big)).toBe(true)
    expect(p.attachments[3].mimeType).toBe('message/rfc822')
    const fwd = await parse(p.attachments[3].content)
    expect(fwd.subject).toBe('Orig')
  })

  it('streams base64 in 76-character lines', async () => {
    const chunks = []
    for await (const c of messageStream({ from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't', attachments: [{ filename: 'x', data: Readable.from([Buffer.alloc(100), Buffer.alloc(13)]) }] })) {
      chunks.push(String(c))
    }
    const b64 = chunks.join('').split('\r\n').filter(l => /^[A-Za-z0-9+/=]+$/.test(l) && l.length > 20)
    expect(b64.slice(0, -1).every(l => l.length === 76)).toBe(true)
  })

  it('removes line breaks from header values', async () => {
    const { raw } = await buildMessage({ from: 'a@example.com', to: 'b@example.com', subject: 'x\r\nBcc: evil@example.com', text: '' })
    expect(text(raw)).not.toMatch(/^Bcc:/m)
  })
})

describe('buildReadReceipt', () => {
  it('writes a multipart/report that postal-mime reads', async () => {
    const { raw } = buildReadReceipt({
      from: 'test@example.com', to: 'ann@example.com', subject: 'Read: Hello',
      text: 'Your message to test@example.com was displayed.',
      original: { messageId: '<a@bm.test>', recipient: 'test@example.com' }
    })
    checkLines(raw)
    const t = text(raw)
    expect(t).toContain('Content-Type: multipart/report; report-type=disposition-notification;')
    expect(t).toContain('Disposition: manual-action/MDN-sent-manually; displayed')
    expect(t).toContain('Original-Message-ID: <a@bm.test>')
    expect(t).toContain('Final-Recipient: rfc822;test@example.com')
    const p = await parse(raw)
    expect(p.subject).toBe('Read: Hello')
    expect(p.text.trim()).toBe('Your message to test@example.com was displayed.')
    expect(p.references).toBe('<a@bm.test>')
  })
})

describe('MIME helpers', () => {
  it('formats addresses', () => {
    expect(formatAddress({ name: 'Ann', address: 'a@x' })).toBe('Ann <a@x>')
    expect(formatAddress({ name: 'Smith, Bo', address: 'b@x' })).toBe('"Smith, Bo" <b@x>')
    expect(formatAddress({ name: 'Zoë', address: 'z@x' })).toBe('=?UTF-8?B?Wm/Dqw==?= <z@x>')
    expect(formatAddress('c@x')).toBe('c@x')
  })

  it('encodes text, params and dates', () => {
    expect(encodeText('plain')).toBe('plain')
    expect(encodeText('ä')).toBe('=?UTF-8?B?w6Q=?=')
    expect(mimeParam('filename', 'a b.txt')).toBe('filename="a b.txt"')
    expect(mimeParam('filename', 'ä.txt')).toBe("filename*=UTF-8''%C3%A4.txt")
    expect(formatDate(new Date('2026-11-01T09:05:00Z'))).toBe('Sun, 01 Nov 2026 09:05:00 +0000')
    expect(foldHeader('To', 'a@x, b@x')).toBe('To: a@x, b@x')
  })

  it('writes quoted-printable with soft breaks', () => {
    const qp = encodeQuotedPrintable('ä'.repeat(40) + ' end ')
    for (const l of qp.split('\r\n')) expect(l.length).toBeLessThanOrEqual(76)
    expect(qp.endsWith('end=20')).toBe(true)
  })
})
