// Mail is hostile input. Every 1 MB case here must finish in under 500 ms:
// a quadratic regex (a run that backtracks at every start) takes minutes.

import { describe, it, expect } from 'vitest'
import * as s from '#shared/schema.js'
import { envelope as envelopeSchema, TEXT_MAX_CHARS } from '#shared/ai-tools.js'
import { trimQuotesAndSignature } from '../../server/lib/envelope/quotes.js'
import { headerDigest, allRawHeaders, parseAuthResults, parseReceived } from '../../server/lib/envelope/headers.js'
import { mimeLeaves, rawHeaderList } from '../../server/lib/envelope/mime.js'
import { buildEnvelope } from '../../server/lib/envelope/envelope.js'

const MB = 1 << 20
const LIMIT_MS = 500
const enc = new TextEncoder()

async function fast(fn) {
  const t = performance.now()
  const r = await fn()
  const ms = performance.now() - t
  expect(ms).toBeLessThan(LIMIT_MS)
  return r
}

const sp = n => ' '.repeat(n)
const RECEIVED = 'Received: from mx.sender.example (mx.sender.example [192.0.2.1]) by mail.boomail.test; Mon, 16 Nov 2026 09:00:05 +0000'

describe('hostile bodies: trimQuotesAndSignature', () => {
  const cases = {
    'a long run of spaces inside a line': `a${sp(MB)}b`,
    'a line of only spaces': sp(MB),
    'spaces and tabs before the end': `a${' \t'.repeat(MB / 2)}`,
    'a run of >': '>'.repeat(MB),
    'a run of <': '<'.repeat(MB),
    'many quoted lines with trailing space': `x\n${`> q${sp(100)}\n`.repeat(MB / 104)}`,
    'wrote and spaces, no colon': `wrote${sp(MB)}x\n> q`,
    'wrote: and spaces, then text': `wrote:${sp(MB)}x\n> q`,
    'many wrote: lines': 'wrote: '.repeat(MB / 7) + '\n> q',
    'a run of dashes': '-'.repeat(MB),
    'dashes around original message, unclosed': `x\n--- original message ${'-'.repeat(MB)}x`,
    'a run of underscores': `${'_'.repeat(MB)}x`,
    'many From: lines after blank runs': `text\n${'From: a\n\n\n'.repeat(MB / 10)}`,
    'many signature lines': '-- \n'.repeat(MB / 4),
    'many lines with trailing spaces': `x${sp(50)}\n`.repeat(MB / 52)
  }
  for (const [name, text] of Object.entries(cases)) {
    it(name, async () => {
      const r = await fast(() => trimQuotesAndSignature(text))
      expect(typeof r.text).toBe('string')
    })
  }

  it('cuts trailing spaces from each line', () => {
    expect(trimQuotesAndSignature(`a${sp(10)}\nb\t \n`).text).toBe('a\nb')
  })
})

describe('hostile headers', () => {
  it('Authentication-Results with long runs', async () => {
    for (const v of [
      `mail.boomail.test; spf=pass ${'a.'.repeat(MB / 2)}`,
      `mail.boomail.test; spf=pass smtp.mailfrom="${'x'.repeat(MB)}`,
      `mail.boomail.test; spf=pass ${'('.repeat(MB)}`,
      `mail.boomail.test; ${'a.b='.repeat(MB / 4)}`,
      `mail.boomail.test; spf=pass${sp(MB)}x`,
      `mail.boomail.test; ${';'.repeat(MB)}`
    ]) {
      const r = await fast(() => parseAuthResults(v))
      expect(r.id).toBe('mail.boomail.test')
    }
    expect(parseAuthResults('m; spf=pass smtp.mailfrom="a b@c.example" header.d = d.example').results[0].props)
      .toEqual({ 'smtp.mailfrom': 'a b@c.example', 'header.d': 'd.example' })
  })

  it('Received with long runs', async () => {
    for (const v of [`from ${sp(MB)}x`, `from a [${'1'.repeat(MB)}`, `from a ${'['.repeat(MB)} by b`, `${'by '.repeat(MB / 3)}`,
      `from a ${')'.repeat(MB)} by b`, `from a (${'('.repeat(MB)}) by b`, `from a (unknown [${'1.'.repeat(MB / 2)}]) by b`, `from a (${'a.'.repeat(MB / 2)} [1.2.3.4]) by b`]) {
      await fast(() => parseReceived(v))
    }
  })

  it('header blocks with long runs in every header the digest reads', async () => {
    const long = {
      'From name': `From: "${'a'.repeat(MB)}" <x@sender.example>`,
      'From name of dots': `From: ${'a.'.repeat(MB / 2)} <x@sender.example>`,
      'From name of @': `From: "${'a@b.'.repeat(MB / 4)}" <x@sender.example>`,
      'Return-Path spaces': `Return-Path: <a@b${sp(MB)}x>`,
      'Reply-To <': `Reply-To: ${'<'.repeat(MB)}`,
      'X-Spamd-Result digits': `X-Spamd-Result: default: True [${'1'.repeat(MB)}`,
      'X-Spamd-Result symbol': `X-Spamd-Result: default: True [1.0 / 15.0]; ${'A'.repeat(MB)}!`,
      'X-Spamd-Result spaces': `X-Spamd-Result: default: True [${sp(MB)}x`,
      'X-Spam-Status tests': `X-Spam-Status: Yes, score=1 tests=${'A,'.repeat(MB / 2)}`,
      'Message-ID <': `Message-ID: <${'a'.repeat(MB)}`,
      'Delivered-To >': `Delivered-To: ${'>'.repeat(MB)}`
    }
    for (const [name, line] of Object.entries(long)) {
      const raw = [`X-Rspamd-Score: 1`, line.startsWith('X-Sp') ? line : 'X-Spam: no', RECEIVED, 'Authentication-Results: mail.boomail.test; spf=pass', line, 'From: a@sender.example'].join('\r\n')
      const d = await fast(() => headerDigest(raw, { authservId: 'mail.boomail.test' }))
      expect(d.auth, name).toBeTruthy()
      await fast(() => allRawHeaders(raw))
    }
  })

  it('a header block of many folded lines', async () => {
    const raw = `X-Long: a${'\r\n '.repeat(MB / 3)}b\r\nFrom: a@b.example`
    const list = await fast(() => rawHeaderList(raw))
    expect(list.map(h => h.key)).toEqual(['x-long', 'from'])
  })
})

describe('hostile MIME and envelopes', () => {
  const message = (headers, body) => enc.encode(`From: a@sender.example\r\nTo: b@example.com\r\nSubject: s\r\n${headers}\r\n${body}`)

  it('boundary-like lines and long lines in a multipart body', async () => {
    const body = [`--b${sp(MB / 2)}x`, `${'--b'.repeat(MB / 6)}`, '--b', 'Content-Type: text/plain', '', 'hi', '--b--', ''].join('\r\n')
    const raw = message('Content-Type: multipart/mixed; boundary="b"\r\n', body)
    const leaves = await fast(() => mimeLeaves(raw))
    expect(leaves.map(l => l.section)).toEqual(['1'])
  })

  for (const [name, body] of Object.entries({
    'spaces inside a line': `a${sp(MB)}b`,
    'a run of <': '<'.repeat(MB),
    'a run of >': '>'.repeat(MB),
    'a long URL': `https://${'a'.repeat(MB)}`,
    'quoted lines': '> q\n'.repeat(MB / 4)
  })) {
    it(`a plain text body: ${name}`, async () => {
      const raw = message('Content-Type: text/plain; charset=utf-8\r\n', body)
      const e = await fast(() => buildEnvelope({ folder: 'INBOX', fetched: { uid: 1, uidValidity: 1, flags: [], size: raw.length, internalDate: '2026-11-20T00:00:00Z', raw } }))
      expect(s.check(envelopeSchema, e).errors).toEqual([])
      expect(e.body.text.length).toBeLessThanOrEqual(TEXT_MAX_CHARS)
    })
  }

  it('an HTML-only body through core\'s converter', async () => {
    for (const html of [`<p>${sp(MB)}x</p>`, '<'.repeat(MB), `<a href="${'x'.repeat(MB)}`, `<div style="${'display:'.repeat(MB / 8)}">x</div>`]) {
      const raw = message('Content-Type: text/html; charset=utf-8\r\n', html)
      const e = await fast(() => buildEnvelope({ folder: 'INBOX', fetched: { uid: 1, uidValidity: 1, flags: [], size: raw.length, internalDate: '2026-11-20T00:00:00Z', raw } }))
      expect(e.body.from).toBe('html')
    }
  })
})
