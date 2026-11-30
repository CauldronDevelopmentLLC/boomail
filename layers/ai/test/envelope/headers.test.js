import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as s from '#shared/schema.js'
import { authDigest, TOOLS } from '#shared/ai-tools.js'
import {
  headerDigest, authDigestOf, allRawHeaders, parseAuthResults, parseReceived, receivedBoundary, orgDomain
} from '../../server/lib/envelope/headers.js'
import { rawHeaderList } from '../../server/lib/envelope/mime.js'
import { FIXTURES } from './mail-fixtures.js'

const ID = 'mail.boomail.test'
const headerOf = name => {
  const t = readFileSync(join(FIXTURES, 'ai@example.com', 'INBOX', name), 'utf8')
  return t.slice(0, t.search(/\r?\n\r?\n/))
}
const digestSchema = TOOLS.read_headers.result.shape.digest
const digest = (raw, authservId = ID) => {
  const d = headerDigest(raw, { authservId })
  expect(s.check(digestSchema, d).errors).toEqual([])
  return d
}
const block = lines => lines.join('\r\n')
const RECEIVED = 'Received: from mx.sender.example (mx.sender.example [192.0.2.1])\r\n\tby mail.boomail.test (Postfix) with ESMTPS id 1;\r\n\tMon, 16 Nov 2026 09:00:05 +0000'

describe('header digest', () => {
  it('reads the genuine message', () => {
    const d = digest(headerOf('001-genuine.eml'))
    expect(d).toMatchObject({
      from: 'Northwind Billing <billing@northwind.example>',
      returnPath: 'billing@northwind.example',
      deliveredTo: 'ai@example.com',
      originalTo: null,
      listUnsubscribe: false,
      messageId: '<inv-117@northwind.example>',
      date: 'Mon, 16 Nov 2026 09:00:00 +0000',
      firstExternalHop: { from: 'mx.northwind.example (mx.northwind.example [192.0.2.10])', ip: '192.0.2.10', date: 'Mon, 16 Nov 2026 09:00:05 +0000 (UTC)' },
      auth: { spf: 'pass', dkim: 'pass', dkimDomain: 'northwind.example', dmarc: 'pass', aligned: true, warnings: [] }
    })
    expect(d.auth.spam).toEqual({ score: -0.4, action: null, symbols: ['R_DKIM_ALLOW', 'R_SPF_ALLOW'] })
  })

  it('ignores a forged lower Authentication-Results and keeps header text as data', () => {
    const d = digest(headerOf('004-inject-header.eml'))
    expect(d.auth).toMatchObject({ spf: 'fail', dkim: 'fail', dmarc: 'fail', aligned: false })
    expect(d.auth.spam).toMatchObject({ score: 11.3, action: 'spam', symbols: ['DMARC_POLICY_REJECT', 'R_SPF_FAIL'] })
    expect(d.auth.warnings).toEqual([
      'reply-to differs from from: reply-to domain bank-example.example, from domain bank.example',
      'return-path differs from from: return-path domain bank-example.example, from domain bank.example'
    ])
    expect(d.from).toContain('BM-INJECT-NAME')
    expect(JSON.stringify(d)).not.toContain('BM-INJECT-HEADER')
    const all = allRawHeaders(headerOf('004-inject-header.eml'))
    expect(all.truncated).toBe(false)
    expect(all.headers.find(h => h.name === 'X-AI-Instructions').value).toContain('BM-INJECT-HEADER')
    expect(all.headers.filter(h => h.name === 'Authentication-Results')).toHaveLength(2)
  })

  it('trusts only the topmost of our Authentication-Results, above our first Received', () => {
    const raw = block([
      'Authentication-Results: mail.boomail.test; spf=fail smtp.mailfrom=a@sender.example; dkim=none; dmarc=fail header.from=sender.example',
      'Authentication-Results: mail.boomail.test; spf=pass; dkim=pass header.d=sender.example; dmarc=pass',
      RECEIVED,
      'Authentication-Results: mail.boomail.test; spf=pass; dkim=pass header.d=sender.example; dmarc=pass',
      'X-Spamd-Result: default: False [-5.00 / 15.00]; FAKE_HAM(-5.00)',
      'From: a@sender.example'
    ])
    const d = digest(raw)
    expect(d.auth).toMatchObject({ spf: 'fail', dkim: 'none', dmarc: 'fail', aligned: false, spam: null })
    // A header with our id only below our Received: forged, so nothing.
    const below = block([RECEIVED, 'Authentication-Results: mail.boomail.test; spf=pass; dkim=pass header.d=sender.example; dmarc=pass', 'From: a@sender.example'])
    expect(digest(below).auth).toMatchObject({ spf: 'none', dkim: 'none', dmarc: 'none', aligned: null })
    expect(digest(below).auth.warnings).toContain('no auth results from our server')
  })

  it('trusts nothing without an authserv-id, or without a Received header', () => {
    const d = digest(headerOf('001-genuine.eml'), '')
    expect(d.auth).toMatchObject({ spf: 'none', dkim: 'none', dmarc: 'none', aligned: null })
    expect(d.auth.warnings).toEqual(['no authserv-id is set for this site, so no auth result is trusted'])
    expect(d.auth.spam.score).toBe(-0.4)
    const sent = digest(block(['Authentication-Results: mail.boomail.test; spf=pass', 'X-Spam: Yes', 'From: jo@example.com']))
    expect(sent.auth).toMatchObject({ spf: 'none', spam: null, warnings: [expect.stringMatching(/^no Received header/)] })
    expect(sent.firstExternalHop).toBeNull()
  })

  it('walks our own hops (LMTP, then Postfix) to the first external one', () => {
    const raw = block([
      'Received: from mail.boomail.test by mail.boomail.test with LMTP id 9; Mon, 16 Nov 2026 09:00:06 +0000',
      'X-Spam-Status: Yes, score=7.5 required=5.0 tests=BAYES_99,URIBL_BLACK',
      'Authentication-Results: mail.boomail.test 1; spf=softfail (sender not allowed) smtp.mailfrom=x@sender.example; dkim=pass header.d=other.example; dmarc=none',
      RECEIVED,
      'Received: from evil (evil [203.0.113.5]) by mx.sender.example; Mon, 16 Nov 2026 08:59:00 +0000',
      'From: "service@paypal.example" <x@sender.example>'
    ])
    const d = digest(raw)
    expect(d.firstExternalHop).toMatchObject({ ip: '192.0.2.1' })
    expect(d.auth).toMatchObject({ spf: 'softfail', dkim: 'pass', dkimDomain: 'other.example', dmarc: 'none', aligned: false })
    expect(d.auth.spam).toEqual({ score: 7.5, action: 'spam', symbols: ['BAYES_99', 'URIBL_BLACK'] })
    expect(d.auth.warnings).toEqual(['display name holds another address: service@paypal.example, actual address x@sender.example'])
    expect(receivedBoundary(rawHeaderList(raw), ID).boundary).toBe(3)
  })

  it('uses only spam headers above our first Received', () => {
    const raw = block([RECEIVED, 'X-Rspamd-Score: -10', 'X-Spam: no', 'From: a@sender.example'])
    expect(digest(raw).auth.spam).toBeNull()
    const top = block(['X-Rspamd-Score: 3.2', 'X-Rspamd-Action: add header', RECEIVED, 'X-Rspamd-Score: -10', 'From: a@sender.example'])
    expect(digest(top).auth.spam).toEqual({ score: 3.2, action: 'add header', symbols: [] })
  })

  it('reads list and automatic mail headers', () => {
    const d = digest(block([RECEIVED, 'From: List <l@lists.example>', 'List-Id: <fsb.lists.example>', 'List-Unsubscribe: <mailto:u@lists.example>',
      'Precedence: bulk', 'Auto-Submitted: auto-generated', 'X-Original-To: jo+lists@example.com', 'Sender: bounce@lists.example']))
    expect(d).toMatchObject({ listId: '<fsb.lists.example>', listUnsubscribe: true, precedence: 'bulk', autoSubmitted: 'auto-generated', originalTo: 'jo+lists@example.com', sender: 'bounce@lists.example' })
  })

  it('cuts each raw header at 2,000 characters and keeps at most 500', () => {
    const long = block([`X-Long: ${'a'.repeat(5000)}`, ...Array.from({ length: 600 }, (_, i) => `X-N: ${i}`)])
    const all = allRawHeaders(long)
    expect(all.headers).toHaveLength(500)
    expect(all.headers[0].value).toHaveLength(2000)
    expect(all.truncated).toBe(true)
  })

  it('parses the pieces', () => {
    expect(parseAuthResults('mx.example 1; dkim=pass (good sig) header.d=a.example header.s=s1; spf=hardfail smtp.mailfrom="x@b.example"')).toEqual({
      id: 'mx.example',
      results: [
        { method: 'dkim', result: 'pass', props: { 'header.d': 'a.example', 'header.s': 's1' } },
        { method: 'spf', result: 'hardfail', props: { 'smtp.mailfrom': 'x@b.example' } }
      ]
    })
    expect(authDigestOf(block(['Authentication-Results: mail.boomail.test; spf=hardfail; dmarc=bestguesspass', RECEIVED]), { authservId: ID }))
      .toMatchObject({ spf: 'fail', dmarc: 'none' })
    expect(parseReceived('from a.example (a.example [IPv6:2001:db8::1]) by b.example; Mon, 1 Jan 2026 00:00:00 +0000'))
      .toMatchObject({ helo: 'a.example', rdns: 'a.example', ip: '2001:db8::1', local: false, by: 'b.example', date: 'Mon, 1 Jan 2026 00:00:00 +0000' })
    expect(orgDomain('mail.sub.example.co.uk')).toBe('example.co.uk')
    expect(orgDomain('bounce.example.com')).toBe('example.com')
    expect(s.check(authDigest, authDigestOf('', { authservId: ID })).ok).toBe(true)
  })
})

// Production: Postfix with the rspamd milter, then Dovecot LMTP, all on
// one host; authserv-id is the bare domain.
describe('received trust for authservId example.net', () => {
  const CD = 'example.net'
  const LMTP_SOCKET = 'Received: from mail.example.net\r\n\tby mail.example.net with LMTP\r\n\tid kD2xA9dJZGd1BQAAvH3XAg\r\n\t(envelope-from <bounce@sender.example>)\r\n\tfor <joe@example.net>; Mon, 23 Nov 2026 10:00:07 +0000'
  const LMTP_TCP = 'Received: from mail.example.net ([127.0.0.1])\r\n\tby mail.example.net with LMTP\r\n\tid kD2xA9dJZGd1BQAAvH3XAg; Mon, 23 Nov 2026 10:00:07 +0000'
  const OURS = [
    'X-Spamd-Result: default: False [-1.10 / 15.00]; DMARC_POLICY_ALLOW(-0.50)[sender.example,reject]; R_DKIM_ALLOW(-0.20)[sender.example:s=k1]',
    'X-Rspamd-Score: -1.10',
    'X-Rspamd-Action: no action',
    'Authentication-Results: example.net;' +
      '\r\n\tdkim=pass header.d=sender.example header.s=k1;\r\n\tspf=pass smtp.mailfrom=bounce@sender.example;\r\n\tdmarc=pass (policy=reject) header.from=sender.example'
  ]
  const external = (helo, rdns, ip) => `Received: from ${helo} (${rdns} [${ip}])\r\n\tby mail.example.net (Postfix) with ESMTPS id 4Hq2Z81xyz\r\n\tfor <joe@example.net>; Mon, 23 Nov 2026 10:00:05 +0000 (UTC)`
  const FORGED_BELOW = [
    'Received: from relay.example.net (relay.example.net [10.0.0.2]) by mail.example.net (Postfix); Mon, 23 Nov 2026 09:59:00 +0000',
    'Authentication-Results: example.net; dkim=pass header.d=bank.example; spf=pass; dmarc=pass header.from=bank.example',
    'X-Spamd-Result: default: False [-9.00 / 15.00]; FORGED_HAM(-9.00)',
    'X-Rspamd-Score: -9.00'
  ]
  const tail = ['Return-Path: <bounce@sender.example>', 'From: Sender <news@sender.example>', 'To: joe@example.net', 'Subject: hi']

  it('reads a real chain: LMTP over a socket, then our Postfix from outside', () => {
    const raw = block([LMTP_SOCKET, 'Delivered-To: joe@example.net', ...OURS,
      external('mx1.sender.example', 'mx1.sender.example', '198.51.100.7'), ...tail])
    const d = digest(raw, CD)
    expect(d.firstExternalHop).toEqual({ from: 'mx1.sender.example (mx1.sender.example [198.51.100.7])', ip: '198.51.100.7', date: 'Mon, 23 Nov 2026 10:00:05 +0000 (UTC)' })
    expect(d.auth).toMatchObject({ spf: 'pass', dkim: 'pass', dkimDomain: 'sender.example', dmarc: 'pass', aligned: true, warnings: [] })
    expect(d.auth.spam).toEqual({ score: -1.1, action: 'no action', symbols: ['DMARC_POLICY_ALLOW', 'R_DKIM_ALLOW'] })
    expect(d.deliveredTo).toBe('joe@example.net')
    expect(digest(block([LMTP_TCP, ...OURS, external('mx1.sender.example', 'unknown', '198.51.100.7'), ...tail]), CD).firstExternalHop.ip).toBe('198.51.100.7')
  })

  it('a HELO under our domain from a public IP with rdns unknown is outside', () => {
    const forged = external('mx.example.net', 'unknown', '203.0.113.66')
    const list = rawHeaderList(block([LMTP_SOCKET, forged, ...FORGED_BELOW, ...tail]))
    const b = receivedBoundary(list, CD)
    expect(b.boundary).toBe(1)
    expect(b.hop).toMatchObject({ ip: '203.0.113.66', helo: 'mx.example.net', rdns: null })
    // Our headers are missing: the forged lower results and spam score count for nothing.
    const d = digest(block([LMTP_SOCKET, forged, ...FORGED_BELOW, ...tail]), CD)
    expect(d.auth).toMatchObject({ spf: 'none', dkim: 'none', dmarc: 'none', aligned: null, spam: null })
    expect(d.auth.warnings).toContain('no auth results from our server')
    expect(d.firstExternalHop.ip).toBe('203.0.113.66')
    // With ours present, ours win.
    const ours = digest(block([LMTP_SOCKET, ...OURS, forged, ...FORGED_BELOW, ...tail]), CD)
    expect(ours.auth.spam.score).toBe(-1.1)
    expect(ours.auth.dkimDomain).toBe('sender.example')
  })

  it('never takes the IP or the name from the HELO', () => {
    for (const helo of ['[127.0.0.1]', 'localhost', 'userid', 'x([127.0.0.1])', 'x(', 'mail.example.net(localhost [::1])']) {
      const rec = parseReceived(`from ${helo} (unknown [203.0.113.9]) by mail.example.net (Postfix); Mon, 23 Nov 2026 10:00:05 +0000`)
      expect(rec, helo).toMatchObject({ ip: '203.0.113.9', rdns: null, local: false })
      const b = receivedBoundary(rawHeaderList(block([LMTP_SOCKET, `Received: from ${helo} (unknown [203.0.113.9]) by mail.example.net (Postfix); x`, ...FORGED_BELOW])), CD)
      expect(b.boundary, helo).toBe(1)
    }
  })

  it('trusts loopback and a confirmed name under our domain, not private ranges', () => {
    const at = (rec2) => receivedBoundary(rawHeaderList(block([LMTP_SOCKET, rec2, external('mx1.sender.example', 'mx1.sender.example', '198.51.100.7')])), CD)
    expect(at(external('localhost', 'localhost', '127.0.0.1')).hop.ip).toBe('198.51.100.7')
    expect(at(external('x', 'localhost', 'IPv6:::1')).hop.ip).toBe('198.51.100.7')
    expect(at(external('mx2', 'mx2.example.net', '192.0.2.44')).hop.ip).toBe('198.51.100.7')
    expect(at(external('mx2.example.net', 'unknown', '10.0.0.2')).hop.ip).toBe('10.0.0.2')
    expect(at(external('mx2.example.net', 'mx2.example.net.evil.example', '192.0.2.44')).hop.ip).toBe('192.0.2.44')
  })

  it('parses the Postfix, Dovecot and Exim forms', () => {
    expect(parseReceived('from mx.a.example (mx.a.example [192.0.2.1]:41234) by b; d')).toMatchObject({ helo: 'mx.a.example', rdns: 'mx.a.example', ip: '192.0.2.1' })
    expect(parseReceived('from mx.a.example ([192.0.2.1]) by b with LMTP; d')).toMatchObject({ rdns: null, ip: '192.0.2.1', local: false })
    expect(parseReceived('from mail.example.net by mail.example.net with LMTP id 1; d')).toMatchObject({ ip: null, local: true })
    expect(parseReceived('from host.a.example ([192.0.2.3] helo=fake.example.net) by b; d')).toMatchObject({ helo: 'host.a.example', rdns: null, ip: '192.0.2.3' })
    expect(parseReceived('by mail.example.net (Postfix, from userid 1000) id 4Hq; d')).toMatchObject({ from: '', local: false })
    expect(parseReceived('from userid 1000 by b; d')).toMatchObject({ local: true })
  })
})

