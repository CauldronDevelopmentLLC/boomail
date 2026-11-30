// SMTP sender tests on hand-written Postfix transcripts.

import { describe, it, expect } from 'vitest'
import { SmtpClient, dotStuff, bareAddress } from '../smtp.js'
import { replay, S, C, CLOSE } from './sockets.js'

const ehlo = [
  S('250-mail.example.com'),
  S('250-PIPELINING'),
  S('250-SIZE 52428800'),
  S('250-ETRN'),
  S('250-STARTTLS'),
  S('250-AUTH PLAIN LOGIN'),
  S('250-ENHANCEDSTATUSCODES'),
  S('250-8BITMIME'),
  S('250-DSN'),
  S('250 CHUNKING')
]
const auth = Buffer.from('\0test@example.com\0secret').toString('base64')
const start = [
  S('220 mail.example.com ESMTP Postfix'),
  C('EHLO localhost'), ...ehlo,
  C('STARTTLS'), S('220 2.0.0 Ready to start TLS'),
  C('EHLO localhost'), ...ehlo,
  C(`AUTH PLAIN ${auth}`), S('235 2.7.0 Authentication successful')
]

function client(script, opts = {}) {
  let sock
  const smtp = new SmtpClient({
    user: 'test@example.com', password: 'secret', timeout: 2000,
    connect: () => (sock = replay(script)),
    upgrade: s => s,
    ...opts
  })
  return { smtp, state: () => sock.state }
}

const raw = new TextEncoder().encode('From: test@example.com\r\nTo: bo@example.com\r\nSubject: hi\r\n\r\n.leading dot\r\nok\r\n')

describe('SmtpClient on transcripts', () => {
  it('sends with STARTTLS, AUTH PLAIN and dot-stuffing', async () => {
    const { smtp, state } = client([
      ...start,
      C(`MAIL FROM:<test@example.com> SIZE=${raw.length}`), S('250 2.1.0 Ok'),
      C('RCPT TO:<bo@example.com>'), S('250 2.1.5 Ok'),
      C('RCPT TO:<cy@example.com>'), S('250 2.1.5 Ok'),
      C('DATA'), S('354 End data with <CR><LF>.<CR><LF>'),
      C(Buffer.from('From: test@example.com\r\nTo: bo@example.com\r\nSubject: hi\r\n\r\n..leading dot\r\nok\r\n.\r\n')),
      S('250 2.0.0 Ok: queued as 4ABCD1234'),
      C('QUIT'), S('221 2.0.0 Bye'), CLOSE
    ])
    const r = await smtp.send({ from: 'Test <test@example.com>', to: ['bo@example.com', 'Cy <cy@example.com>'], raw })
    expect(r).toEqual({ accepted: ['bo@example.com', 'cy@example.com'], response: '250 2.0.0 Ok: queued as 4ABCD1234' })
    await smtp.quit()
    expect(state().errors).toEqual([])
    expect(state().done).toBe(true)
  })

  it('maps 553 5.7.1 to SENDER_REFUSED and can send again', async () => {
    const { smtp, state } = client([
      ...start,
      C(`MAIL FROM:<someone@elsewhere.example> SIZE=${raw.length}`),
      S('553 5.7.1 <someone@elsewhere.example>: Sender address rejected: not owned by user test@example.com'),
      C('RSET'), S('250 2.0.0 Ok'),
      C(`MAIL FROM:<test@example.com> SIZE=${raw.length}`), S('250 2.1.0 Ok'),
      C('RCPT TO:<nobody@example.com>'), S('550 5.1.1 <nobody@example.com>: Recipient address rejected: User unknown'),
      C('RSET'), S('250 2.0.0 Ok'),
      C(`MAIL FROM:<test@example.com> SIZE=${raw.length}`), S('250 2.1.0 Ok'),
      C('RCPT TO:<bo@example.com>'), S('250 2.1.5 Ok'),
      C('DATA'), S('354 End data with <CR><LF>.<CR><LF>'),
      C(/^From: /), C(/^To: /), C(/^Subject: /), C(''), C('..leading dot'), C('ok'), C('.'),
      S('250 2.0.0 Ok: queued as 4ABCD1235')
    ])
    const e = await smtp.send({ from: 'someone@elsewhere.example', to: ['bo@example.com'], raw }).catch(x => x)
    expect(e).toMatchObject({ code: 'SENDER_REFUSED', detail: { address: 'someone@elsewhere.example', code: 553, enhanced: '5.7.1' } })
    expect(e.detail.reply).toContain('not owned by user')
    await expect(smtp.send({ from: 'test@example.com', to: ['nobody@example.com'], raw }))
      .rejects.toMatchObject({ code: 'RECIPIENT_REFUSED', detail: { address: 'nobody@example.com' } })
    expect((await smtp.send({ from: 'test@example.com', to: ['bo@example.com'], raw })).accepted).toEqual(['bo@example.com'])
    expect(state().errors).toEqual([])
  })

  it('maps 535 to AUTH_FAILED', async () => {
    const { smtp } = client([
      S('220 mail.example.com ESMTP Postfix'),
      C('EHLO localhost'), ...ehlo,
      C('STARTTLS'), S('220 2.0.0 Ready to start TLS'),
      C('EHLO localhost'), ...ehlo,
      C(`AUTH PLAIN ${auth}`), S('535 5.7.8 Error: authentication failed: authentication failure')
    ])
    await expect(smtp.send({ from: 'test@example.com', to: ['bo@example.com'], raw })).rejects.toMatchObject({ code: 'AUTH_FAILED' })
  })

  it('refuses a message over SIZE before sending', async () => {
    const { smtp } = client([...start])
    const big = new Uint8Array(52428801)
    await expect(smtp.send({ from: 'test@example.com', to: ['bo@example.com'], raw: big })).rejects.toMatchObject({ code: 'TOO_LARGE' })
  })

  it('reconnects after the server closes an idle connection', async () => {
    let n = 0
    const scripts = [
      [...start, C(/^MAIL FROM/), S('250 2.1.0 Ok'), C(/^RCPT/), S('250 2.1.5 Ok'), C('DATA'), S('354 go'),
        C(/^From/), C(/^To/), C(/^Subject/), C(''), C(/^\.\./), C('ok'), C('.'), S('250 2.0.0 Ok: queued as A'),
        S('421 4.4.2 mail.example.com Error: timeout exceeded'), CLOSE],
      [...start, C(/^MAIL FROM/), S('250 2.1.0 Ok'), C(/^RCPT/), S('250 2.1.5 Ok'), C('DATA'), S('354 go'),
        C(/^From/), C(/^To/), C(/^Subject/), C(''), C(/^\.\./), C('ok'), C('.'), S('250 2.0.0 Ok: queued as B')]
    ]
    const smtp = new SmtpClient({ user: 'test@example.com', password: 'secret', connect: () => replay(scripts[n++]), upgrade: s => s })
    expect((await smtp.send({ from: 'test@example.com', to: ['bo@example.com'], raw })).response).toContain('queued as A')
    await new Promise(r => setTimeout(r, 20))
    expect((await smtp.send({ from: 'test@example.com', to: ['bo@example.com'], raw })).response).toContain('queued as B')
    expect(n).toBe(2)
  })
})

describe('SMTP helpers', () => {
  it('dot-stuffs and fixes line ends', () => {
    expect(dotStuff(Buffer.from('a\n.b\r\n..c\rd')).toString()).toBe('a\r\n..b\r\n...c\r\nd\r\n.\r\n')
    expect(dotStuff(Buffer.from('.\r\n')).toString()).toBe('..\r\n.\r\n')
  })

  it('takes the bare address', () => {
    expect(bareAddress('"Ann, A." <ann@example.com>')).toBe('ann@example.com')
    expect(bareAddress({ name: 'x', address: 'x@y' })).toBe('x@y')
  })
})
