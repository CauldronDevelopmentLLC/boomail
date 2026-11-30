// ManageSieve client tests on hand-written Dovecot Pigeonhole transcripts.

import { describe, it, expect } from 'vitest'
import { ManageSieveClient, parseScriptErrors } from '../managesieve.js'
import { replay, S, C, CLOSE, splitAt } from './sockets.js'

const caps = [
  S('"IMPLEMENTATION" "Dovecot Pigeonhole"'),
  S('"SIEVE" "fileinto reject envelope encoded-character vacation subaddress comparator-i;ascii-numeric relational regex imap4flags copy include variables body enotify environment mailbox date index ihave duplicate mime foreverypart extracttext"'),
  S('"NOTIFY" "mailto"'),
  S('"SASL" "PLAIN LOGIN"'),
  S('"STARTTLS"'),
  S('"VERSION" "1.0"'),
  S('OK "Dovecot ready."')
]
const auth = Buffer.from('\0test@example.com\0secret').toString('base64')
const login = [...caps, C(`AUTHENTICATE "PLAIN" "${auth}"`), S('OK "Logged in."')]

function client(script, opts = {}) {
  let sock
  const sv = new ManageSieveClient({
    user: 'test@example.com', password: 'secret', timeout: 2000,
    connect: () => (sock = replay(script, opts)),
    ...opts.client
  })
  return { sv, state: () => sock.state }
}

const script = 'require ["fileinto"];\r\nif header :contains "subject" "x" { fileinto "INBOX.x"; }\r\n'
const n = Buffer.byteLength(script)

describe('ManageSieveClient on transcripts', () => {
  it('logs in, lists, gets, puts, activates and logs out', async () => {
    const { sv, state } = client([
      ...login,
      C('LISTSCRIPTS'),
      S('"boomail" ACTIVE'),
      S('"old one"'),
      S('OK "Listscripts completed."'),
      C('GETSCRIPT "boomail"'),
      S(`{${n}}`),
      S(script),
      S('OK "Getscript completed."'),
      C('GETSCRIPT "nope"'),
      S('NO (NONEXISTENT) "Script does not exist."'),
      C(`PUTSCRIPT "new" {${n}+}`),
      C(script),
      S('OK "PUTSCRIPT completed."'),
      C('SETACTIVE "new"'),
      S('OK "Setactive completed."'),
      C('SETACTIVE ""'),
      S('OK "Setactive completed."'),
      C('DELETESCRIPT "boomail"'),
      S('NO (ACTIVE) "You may not delete an active script"'),
      C('DELETESCRIPT "gone"'),
      S('NO (NONEXISTENT) "There is no script by that name"'),
      C('LOGOUT'),
      S('OK "Logout completed."'),
      CLOSE
    ])
    await sv.connect()
    expect(sv.caps.SASL).toBe('PLAIN LOGIN')
    expect(await sv.listScripts()).toEqual([{ name: 'boomail', active: true }, { name: 'old one', active: false }])
    expect(await sv.getScript('boomail')).toBe(script)
    expect(await sv.getScript('nope')).toBe(null)
    await sv.putScript('new', script)
    await sv.setActive('new')
    await sv.setActive('')
    await expect(sv.deleteScript('boomail')).rejects.toMatchObject({ code: 'SIEVE_ERROR' })
    await expect(sv.deleteScript('gone')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await sv.logout()
    expect(state().errors).toEqual([])
    expect(state().done).toBe(true)
  })

  it('reads CHECKSCRIPT and PUTSCRIPT errors from a literal', async () => {
    const bad = 'require ["fileinto"];\r\nif header :contains "subject" {\r\n'
    const msg = 'line 2: error: unexpected end of file, expecting \'}\'.\r\nerror: validation failed.'
    const { sv, state } = client([
      ...login,
      C(`CHECKSCRIPT {${n}+}`), C(script),
      S('OK "Script is valid."'),
      C(`CHECKSCRIPT {${bad.length}+}`), C(bad),
      S(`NO {${msg.length}}`), S(msg),
      C(`PUTSCRIPT "x" {${bad.length}+}`), C(bad),
      S(`NO {${msg.length}}`), S(msg),
      C(`PUTSCRIPT "big" {${n}+}`), C(script),
      S('NO (QUOTA/MAXSIZE) "Script is too large."')
    ])
    await sv.connect()
    expect(await sv.checkScript(script)).toEqual({ ok: true, errors: [] })
    expect(await sv.checkScript(bad)).toEqual({ ok: false, errors: [{ line: 2, message: 'unexpected end of file, expecting \'}\'.' }] })
    await expect(sv.putScript('x', bad)).rejects.toMatchObject({ code: 'SIEVE_ERROR', detail: { line: 2 } })
    await expect(sv.putScript('big', script)).rejects.toMatchObject({ code: 'TOO_LARGE' })
    expect(state().errors).toEqual([])
  })

  it('maps a refused login to AUTH_FAILED', async () => {
    const { sv } = client([...caps, C(`AUTHENTICATE "PLAIN" "${auth}"`), S('NO "Authentication failed."')])
    await expect(sv.connect()).rejects.toMatchObject({ code: 'AUTH_FAILED' })
  })

  it('runs STARTTLS when asked', async () => {
    let tlsSock
    const { sv, state } = client([...caps, C('STARTTLS'), S('OK "Begin TLS negotiation now."')], {
      client: {
        starttls: true,
        // After the handshake the server sends its capabilities again.
        upgrade: () => (tlsSock = replay([...caps, C(`AUTHENTICATE "PLAIN" "${auth}"`), S('OK "Logged in."')]))
      }
    })
    await sv.connect()
    expect(state().errors).toEqual([])
    expect(tlsSock.state.errors).toEqual([])
    expect(tlsSock.state.done).toBe(true)
  })

  it('reads a script split at every offset', async () => {
    const reply = Buffer.from(`{${n}}\r\n${script}\r\nOK "Getscript completed."\r\n`)
    for (let k = 1; k < reply.length; k++) {
      const { sv } = client([...login, C('GETSCRIPT "boomail"'), S(reply)], { split: splitAt(k) })
      await sv.connect()
      expect(await sv.getScript('boomail'), `split at ${k}`).toBe(script)
    }
  }, 20000)
})

describe('parseScriptErrors', () => {
  it('reads Pigeonhole messages', () => {
    expect(parseScriptErrors('script: line 4: error: unknown command \'fileint\'.\nerror: validation failed.'))
      .toEqual([{ line: 4, message: 'unknown command \'fileint\'.' }])
    expect(parseScriptErrors('error: something odd.')).toEqual([{ line: null, message: 'something odd.' }])
  })
})

describe('ManageSieveClient never hangs', () => {
  const quick = { client: { loginTimeout: 60, timeout: 60 } }

  it('fails with MAIL_SERVER when the server sends no greeting, and closes the socket', async () => {
    const { sv, state } = client([], quick)
    const t0 = Date.now()
    await expect(sv.connect()).rejects.toMatchObject({ code: 'MAIL_SERVER', message: expect.stringContaining('greeting') })
    expect(Date.now() - t0).toBeLessThan(1000)
    await new Promise(r => setImmediate(r))
    expect(state().closed).toBe(true)
  })

  it('fails with MAIL_SERVER when AUTHENTICATE gets no answer', async () => {
    const { sv } = client([...caps, C(`AUTHENTICATE "PLAIN" "${auth}"`)], quick)
    await expect(sv.connect()).rejects.toMatchObject({ code: 'MAIL_SERVER', message: expect.stringContaining('AUTHENTICATE') })
  })

  it('fails with MAIL_SERVER when a command after login gets no answer', async () => {
    const { sv } = client([...login, C('LISTSCRIPTS'), S('"boomail" ACTIVE')], quick)
    await sv.connect()
    await expect(sv.listScripts()).rejects.toMatchObject({ code: 'MAIL_SERVER', message: expect.stringContaining('LISTSCRIPTS') })
  })

  it('does not call a refused plaintext login a wrong password', async () => {
    const plain = client([...caps, C(`AUTHENTICATE "PLAIN" "${auth}"`), S('NO "Plaintext authentication disallowed on non-secure (SSL/TLS) connections."')])
    await expect(plain.sv.connect()).rejects.toMatchObject({ code: 'MAIL_SERVER', message: expect.stringContaining('Plaintext') })
    const coded = client([...caps, C(`AUTHENTICATE "PLAIN" "${auth}"`), S('NO (ENCRYPT-NEEDED) "Use TLS."')])
    await expect(coded.sv.connect()).rejects.toMatchObject({ code: 'MAIL_SERVER' })
  })

  it('names the mechanisms and STARTTLS when PLAIN is not offered', async () => {
    const noPlain = [
      S('"IMPLEMENTATION" "Dovecot Pigeonhole"'), S('"SASL" ""'), S('"STARTTLS"'), S('"VERSION" "1.0"'), S('OK "Dovecot ready."')
    ]
    const { sv, state } = client(noPlain)
    await expect(sv.connect()).rejects.toMatchObject({ code: 'MAIL_SERVER', message: expect.stringMatching(/SASL: none.*STARTTLS/) })
    await new Promise(r => setImmediate(r))
    expect(state().closed).toBe(true)
  })

  it('fails with MAIL_SERVER when the server closes the connection at once', async () => {
    const { sv } = client([S('BYE "Too many connections."'), CLOSE])
    await expect(sv.connect()).rejects.toMatchObject({ code: 'MAIL_SERVER' })
  })
})
