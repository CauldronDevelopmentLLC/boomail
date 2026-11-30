// Contract and unit tests for the reader routes: GET /api/message,
// /api/message/part, /api/message/source and POST /api/mdn.

import { describe, it, expect, beforeEach } from 'vitest'
import PostalMime from 'postal-mime'
import { callRoute, setServerStubs } from '#test/contract.js'
import { get, partBytes, source, mdn } from '#shared/api/mail.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import getHandler from '../../server/api/message.get.js'
import partHandler from '../../server/api/message/part.get.js'
import sourceHandler from '../../server/api/message/source.get.js'
import mdnHandler from '../../server/api/mdn.post.js'
import { walk, parseParams, decodeTransfer, knownCharset, disposition } from '../../server/api/message/-mime.js'
import { listUrl, priorityOf, addresses, dateOffset } from '../../server/api/message/-message.js'
import { encodeWord, pickSender } from '../../server/api/message/-mdn.js'
import { fixture, FIXTURES } from '../fixtures/index.js'

const enc = new TextEncoder()

// A tiny fake store over the fixtures: uid n is the n-th fixture.
function store(extra = {}) {
  const names = Object.keys(FIXTURES)
  const flags = new Map()
  const byUid = uid => {
    const name = names[uid - 1]
    if (!name) throw Object.assign(new Error('No such message'), { code: 'NOT_FOUND' })
    return fixture(name)
  }
  const calls = []
  return {
    calls,
    flags,
    impl: {
      fetchMessage: async (folder, uid) => ({
        uid, uidValidity: 7, flags: flags.get(uid) || [], size: byUid(uid).length,
        internalDate: '2026-11-10T10:00:00Z', raw: byUid(uid)
      }),
      fetchSource: async (folder, uid) => byUid(uid),
      fetchPart: async (folder, uid, part) => {
        const p = walk(byUid(uid)).find(x => x.section === part)
        if (!p) throw Object.assign(new Error('No such part'), { code: 'NOT_FOUND' })
        return { headers: enc.encode(p.head), body: p.body }
      },
      setFlags: async (folder, uids, change) => {
        calls.push({ setFlags: [folder, uids, change] })
        for (const u of uids) flags.set(u, [...new Set([...(flags.get(u) || []), ...(change.add || [])])])
      },
      ...extra
    }
  }
}

const uidOf = name => Object.keys(FIXTURES).indexOf(name) + 1

let st, sent
beforeEach(() => {
  st = store()
  sent = []
  setServerStubs({
    mailStore: st.impl,
    submitter: { send: async m => { sent.push(m); return { accepted: m.to, response: '250 OK' } } },
    prefs: { ...defaultPrefs(), identities: { addresses: [{ email: 'test@example.com', name: 'Test User', default: true }] } }
  })
})

describe('MIME walker', () => {
  it('numbers parts like IMAP', () => {
    const leaves = walk(fixture('cid-image.eml'))
    expect(leaves.map(p => [p.section, p.contentType])).toEqual([
      ['1.1.1', 'text/plain'], ['1.1.2', 'text/html'], ['1.2', 'image/png'],
      ['2', 'application/pdf'], ['3', 'image/png']
    ])
    expect(leaves[2].contentId).toBe('logo@boomail.test')
  })

  it('treats a single part message as section 1', () => {
    expect(walk(fixture('plain.eml')).map(p => p.section)).toEqual(['1'])
  })

  it('does not look inside message/rfc822', () => {
    const leaves = walk(fixture('nested.eml'))
    expect(leaves.map(p => p.section)).toEqual(['1.1', '1.2', '2', '3', '4'])
    expect(leaves[2].contentType).toBe('message/rfc822')
    expect(leaves[3].filename).toBe('résumé final.txt')
  })

  it('survives a missing closing boundary', () => {
    expect(walk(fixture('broken.eml')).map(p => p.contentType)).toEqual(['text/plain'])
  })

  it('parses RFC 2231 continuations', () => {
    const p = parseParams("attachment; filename*0*=UTF-8''a%C3%A9; filename*1=b.txt")
    expect(p.params.filename).toBe('aéb.txt')
  })

  it('decodes quoted-printable and base64', () => {
    expect(new TextDecoder().decode(decodeTransfer(enc.encode('a=3Db=\r\nc'), 'quoted-printable'))).toBe('a=bc')
    expect(new TextDecoder().decode(decodeTransfer(enc.encode('aGVs\r\nbG8='), 'base64'))).toBe('hello')
  })

  it('knows common charsets', () => {
    expect(knownCharset('iso-8859-1')).toBe(true)
    expect(knownCharset('x-boomail-unknown')).toBe(false)
  })

  it('writes safe Content-Disposition values', () => {
    expect(disposition('attachment', 'a"b\r\n.txt')).toBe(`attachment; filename="a_b__.txt"; filename*=UTF-8''a_b__.txt`)
    expect(disposition('inline', 'résumé.txt')).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9.txt")
  })
})

describe('header helpers', () => {
  it('picks list URLs', () => {
    expect(listUrl('<mailto:a@b>, <https://x.example/u>')).toBe('https://x.example/u')
    expect(listUrl('NO')).toBe(null)
  })
  it('reads priority', () => {
    expect(priorityOf([{ key: 'x-priority', value: '5 (Lowest)' }])).toBe('low')
    expect(priorityOf([{ key: 'importance', value: 'High' }])).toBe('high')
    expect(priorityOf([])).toBe('normal')
  })
  it("reads the sender's UTC offset from the Date header", () => {
    expect(dateOffset('Mon, 02 Nov 2026 09:30:00 -0800')).toBe(-480)
    expect(dateOffset('Sun, 15 Nov 2026 10:42:00 +0100 (CET)')).toBe(60)
    expect(dateOffset('Sun, 15 Nov 2026 10:42:00 +0530')).toBe(330)
    expect(dateOffset('Sun, 15 Nov 2026 10:42:00 +0000')).toBe(0)
    expect(dateOffset('Sun, 15 Nov 2026 10:42:00 GMT')).toBe(0)
    expect(dateOffset('Sun, 15 Nov 2026 10:42:00 EST')).toBe(-300)
    // -0000: the zone is not known.
    expect(dateOffset('Sun, 15 Nov 2026 10:42:00 -0000')).toBe(null)
    for (const v of [null, '', 'yesterday', 'Sun, 15 Nov 2026 10:42:00', 'Sun, 15 Nov 2026 10:42:00 +9900']) expect(dateOffset(v), String(v)).toBe(null)
  })

  it('flattens groups', () => {
    expect(addresses('a@b.c, G: d@e.f, g@h.i;').map(a => a.address)).toEqual(['a@b.c', 'd@e.f', 'g@h.i'])
  })
})

describe('GET /api/message', () => {
  const read = (name, extra = {}) => callRoute(get, getHandler, { query: { folder: 'INBOX', uid: uidOf(name), ...extra } })

  it('returns every fixture in the contract shape', async () => {
    for (const name of Object.keys(FIXTURES)) {
      const res = await read(name)
      expect(res.status, name).toBe(200)
      expect(res.body.uid).toBe(uidOf(name))
    }
  })

  it('reads a plain message', async () => {
    const { body } = await read('plain.eml')
    expect(body.from).toEqual([{ name: 'Ann Example', address: 'ann@example.com' }])
    expect(body.text).toContain('Café ☃')
    expect(body.html).toBe(null)
    expect(body.show).toBe('text')
    expect(body.parts).toEqual([])
    expect(body.date).toBe('2026-11-01T10:00:00.000Z')
    expect(body.dateOffset).toBe(0)
    expect(body.mdn).toBe(null)
  })

  it('opens HTML mail as HTML', async () => {
    const { body } = await read('html-hostile.eml')
    expect(body.dateOffset).toBe(-480)
    expect(body.show).toBe('html')
    expect(body.html).toContain('<script>') // as sent; the browser cleans it
  })

  it('lists cid images and attachments', async () => {
    const { body } = await read('cid-image.eml')
    expect(body.priority).toBe('high')
    expect(body.parts).toEqual([
      { part: '1.2', filename: 'logo.png', contentType: 'image/png', size: 70, inline: true, contentId: 'logo@boomail.test' },
      { part: '2', filename: 'quote-1187.pdf', contentType: 'application/pdf', size: 30, inline: false, contentId: null },
      { part: '3', filename: 'mount-rev3.png', contentType: 'image/png', size: 70, inline: true, contentId: null }
    ])
  })

  it('shows a notice for an unknown charset', async () => {
    const { body } = await read('charset-unknown.eml')
    expect(body.charsetNotice).toMatch(/x-boomail-unknown/)
    expect(body.text).toContain('Café')
  })

  it('decodes ISO-8859-1 and RFC 2047', async () => {
    const { body } = await read('latin1-qp.eml')
    expect(body.subject).toBe('Grüße aus Köln')
    expect(body.from[0].name).toBe('Jörg Müller')
    expect(body.text).toContain('Schöne Grüße')
    expect(body.charsetNotice).toBe(null)
  })

  it('reports a read receipt request until it is sent', async () => {
    const { body } = await read('receipt.eml')
    expect(body.mdn).toEqual({ to: { name: 'Bob Sender', address: 'bob@example.com' } })
    expect(body.priority).toBe('high')
    st.flags.set(uidOf('receipt.eml'), ['mdnSent'])
    expect((await read('receipt.eml')).body.mdn).toBe(null)
  })

  it('reads List-* headers', async () => {
    const { body } = await read('list.eml')
    expect(body.list).toEqual({
      id: 'Free Software Business <fsb.fsb.example>',
      post: 'mailto:fsb@fsb.example',
      help: 'mailto:fsb-request@fsb.example?subject=help',
      subscribe: 'https://lists.fsb.example/fsb/subscribe',
      unsubscribe: 'https://lists.fsb.example/fsb/unsubscribe',
      archive: 'https://lists.fsb.example/fsb/archive',
      owner: 'mailto:fsb-owner@fsb.example'
    })
  })

  it('handles nested parts, groups and threads', async () => {
    const { body } = await read('nested.eml')
    expect(body.to.map(a => a.address)).toEqual(['test@example.com', 'dave@example.com', 'erin@example.com'])
    expect(body.references).toEqual(['<a@boomail.test>', '<b@boomail.test>'])
    expect(body.inReplyTo).toBe('<b@boomail.test>')
    expect(body.text).toContain('Body text.')
    expect(body.html).toContain('<i>HTML</i>')
    expect(body.parts.map(p => p.part)).toEqual(['2', '3', '4'])
  })

  it('falls back to INTERNALDATE for a bad Date', async () => {
    const { body } = await read('broken.eml')
    expect(body.date).toBe('2026-11-10T10:00:00.000Z')
    expect(body.dateOffset).toBe(null)
    expect(body.text).toContain('closing boundary')
  })

  it('needs a session', async () => {
    const res = await callRoute(get, getHandler, { query: { folder: 'INBOX', uid: 1 }, session: null })
    expect(res.status).toBe(401)
  })

  it('rejects a bad uid', async () => {
    const res = await callRoute(get, getHandler, { query: { folder: 'INBOX', uid: 'x' }, raw: true })
    expect(res.status).toBe(400)
  })
})

describe('GET /api/message/part', () => {
  const part = (name, p, extra = {}) =>
    callRoute(partBytes, partHandler, { query: { folder: 'INBOX', uid: uidOf(name), part: p, ...extra } })

  it('serves an image inline with its type', async () => {
    const res = await part('cid-image.eml', '1.2')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-disposition')).toMatch(/^inline; filename="logo.png"/)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect([...res.body.slice(1, 4)].map(c => String.fromCharCode(c)).join('')).toBe('PNG')
  })

  it('adds attachment with download=1', async () => {
    const res = await part('cid-image.eml', '2', { download: 1 })
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="quote-1187.pdf"/)
    expect(new TextDecoder().decode(res.body)).toMatch(/^%PDF/)
  })

  it('never serves HTML from a message as HTML', async () => {
    const res = await part('nested.eml', '4')
    expect(res.headers.get('content-type')).toBe('application/octet-stream')
    expect(res.headers.get('content-disposition')).toMatch(/^attachment;/)
    expect(res.headers.get('content-security-policy')).toContain('sandbox')
  })

  it('decodes an RFC 2231 file name', async () => {
    const res = await part('nested.eml', '3')
    expect(res.headers.get('content-disposition')).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9%20final.txt")
    expect(new TextDecoder().decode(res.body)).toBe('résumé')
  })

  it('rejects a bad part id', async () => {
    const res = await part('plain.eml', '../1')
    expect(res.status).toBe(400)
    expect(res.body.error.field).toBe('part')
  })
})

describe('GET /api/message/source', () => {
  it('returns the raw source as text/plain', async () => {
    const res = await callRoute(source, sourceHandler, { query: { folder: 'INBOX', uid: uidOf('html-hostile.eml') } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.body).toContain('Message-ID: <hostile-1@boomail.test>')
  })
})

describe('POST /api/mdn', () => {
  const send = (name, headers) => callRoute(mdn, mdnHandler, { body: { folder: 'INBOX', uid: uidOf(name) }, headers })

  it('sends a multipart/report receipt and sets $MDNSent', async () => {
    const res = await send('receipt.eml')
    expect(res.status).toBe(204)
    expect(sent).toHaveLength(1)
    expect(sent[0].from).toBe('test@example.com')
    expect(sent[0].to).toEqual(['bob@example.com'])
    const parsed = await PostalMime.parse(sent[0].raw)
    expect(parsed.subject).toBe('Read: Please confirm')
    expect(parsed.inReplyTo).toBe('<receipt-1@boomail.test>')
    const raw = new TextDecoder().decode(sent[0].raw)
    expect(raw).toMatch(/Content-Type: multipart\/report; report-type=disposition-notification/)
    expect(raw).toContain('Disposition: manual-action/MDN-sent-manually; displayed')
    expect(raw).toContain('Original-Message-ID: <receipt-1@boomail.test>')
    expect(st.calls).toContainEqual({ setFlags: ['INBOX', [uidOf('receipt.eml')], { add: ['mdnSent'] }] })
  })

  it('sends only once', async () => {
    await send('receipt.eml')
    const res = await send('receipt.eml')
    expect(res.status).toBe(400)
    expect(sent).toHaveLength(1)
  })

  it('refuses a message without a request', async () => {
    const res = await send('plain.eml')
    expect(res.status).toBe(400)
    expect(sent).toHaveLength(0)
  })

  it('needs the X-Boomail header', async () => {
    const res = await callRoute(mdn, mdnHandler, { body: { folder: 'INBOX', uid: uidOf('receipt.eml') }, headers: { 'x-boomail': '0' } })
    expect(res.status).toBe(403)
    expect(sent).toHaveLength(0)
  })

  it('encodes non-ASCII subjects', () => {
    expect(encodeWord('Read: Grüße')).toMatch(/^=\?UTF-8\?B\?/)
    expect(encodeWord('a\r\nBcc: x@y')).toBe('a Bcc: x@y')
  })

  it('picks the identity the message was sent to', () => {
    const ids = [
      { name: 'Main', email: 'main@example.com', default: true },
      { name: 'Quotes', email: '*@joe.example' }
    ]
    expect(pickSender(ids, [{ name: '', address: 'quotes@joe.example' }], 'u@x.y')).toEqual({ name: 'Quotes', address: 'quotes@joe.example' })
    expect(pickSender(ids, [{ name: '', address: 'other@else.example' }], 'u@x.y')).toEqual({ name: 'Main', address: 'main@example.com' })
    expect(pickSender([], [], 'u@x.y')).toEqual({ name: '', address: 'u@x.y' })
  })
})
