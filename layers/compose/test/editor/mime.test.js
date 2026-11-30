import { describe, it, expect } from 'vitest'
import { testMessage } from '#shared/adapters.js'
import { composeReadMessage } from '../../server/api/compose/-read.js'

const enc = new TextEncoder()
const crlf = lines => enc.encode(lines.join('\r\n'))

describe('reading the original with postal-mime', () => {
  it('reads a plain message from the shared test helper', async () => {
    const m = await composeReadMessage(testMessage({
      from: 'Maria Rossi <maria@example.it>', to: 'quotes@jo.example.com', cc: 'Ann <ann@example.com>, bo@example.com',
      subject: 'Quote for the spindle mount', body: 'Hi Jo,\r\nAttached are the drawings.', messageId: '<m1@example.it>',
      references: '<r0@example.it>'
    }))
    expect(m.from).toEqual([{ name: 'Maria Rossi', address: 'maria@example.it' }])
    expect(m.to).toEqual([{ name: '', address: 'quotes@jo.example.com' }])
    expect(m.cc).toEqual([{ name: 'Ann', address: 'ann@example.com' }, { name: '', address: 'bo@example.com' }])
    expect(m.subject).toBe('Quote for the spindle mount')
    expect(m.messageId).toBe('<m1@example.it>')
    expect(m.references).toEqual(['<r0@example.it>'])
    expect(m.text.trim()).toBe('Hi Jo,\nAttached are the drawings.')
    expect(m.date.toISOString()).toBe('2026-11-01T10:00:00.000Z')
  })

  it('reads attachments as bytes', async () => {
    const m = await composeReadMessage(testMessage({ body: 'See file.', attachment: { name: 'note.txt', type: 'text/plain', content: 'attached text' } }))
    expect(m.text.trim()).toBe('See file.')
    expect(m.attachments.map(a => [a.name, a.type])).toEqual([['note.txt', 'text/plain']])
    expect(m.attachments[0].data).toBeInstanceOf(Uint8Array)
    expect(new TextDecoder().decode(m.attachments[0].data)).toBe('attached text')
  })

  it('reads X-Original-To, Delivered-To and groups', async () => {
    const m = await composeReadMessage(crlf([
      'Delivered-To: jo@example.com',
      'X-Original-To: quotes@jo.example.com',
      'Delivered-To: quotes@jo.example.com',
      'From: =?UTF-8?B?TWFyaWEgUm/Dn2k=?= <maria@example.it>',
      'To: Team: a@b.c, "Rossi, Maria" <maria@example.it>;',
      'Subject: hi',
      '',
      'body',
      ''
    ]))
    expect(m.from[0].name).toBe('Maria Roßi')
    expect(m.to).toEqual([{ name: '', address: 'a@b.c' }, { name: 'Rossi, Maria', address: 'maria@example.it' }])
    expect(m.xOriginalTo.map(a => a.address)).toEqual(['quotes@jo.example.com'])
    expect(m.deliveredTo.map(a => a.address)).toEqual(['jo@example.com', 'quotes@jo.example.com'])
  })

  it('falls back to the HTML part as text', async () => {
    const m = await composeReadMessage(crlf([
      'From: a@b.c', 'Subject: x', 'Content-Type: text/html; charset=utf-8', '', '<p>html &amp; <b>bold</b></p><p>two</p>', ''
    ]))
    expect(m.text.trim()).toMatch(/^html & bold\s+two$/)
  })

  it('quotes HTML-only mail with core\'s converter: no link hosts or bullets, hidden text dropped', async () => {
    const html = '<div style="display:none">Preheader 50% off</div>' +
      '<p>Hi   Jo,\n  see <a href="https://example.com/x">the drawings</a>.</p>' +
      '<ul><li>one</li><li>two</li></ul><p>Maria</p>'
    const m = await composeReadMessage(crlf([
      'From: a@b.c', 'Subject: x', 'Content-Type: text/html; charset=utf-8', '', html, ''
    ]))
    expect(m.text).toBe('Hi Jo, see the drawings.\none\ntwo\nMaria')
  })

  it('keeps a forwarded message/rfc822 part as an attachment', async () => {
    const m = await composeReadMessage(crlf([
      'From: a@b.c', 'Subject: fw', 'Content-Type: multipart/mixed; boundary=xx', '',
      '--xx', 'Content-Type: text/plain', '', 'see below',
      '--xx', 'Content-Type: message/rfc822', '', 'From: c@d.e', 'Subject: inner', '', 'inner body',
      '--xx--', ''
    ]))
    expect(m.text.trim()).toBe('see below')
    expect(m.attachments.map(a => a.type)).toEqual(['message/rfc822'])
    expect(m.attachments[0].name).toMatch(/\.eml$/)
  })
})
