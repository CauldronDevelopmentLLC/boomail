// Login with a bare user name: the site's domain from the Host header, or
// runtime config loginDomain.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { callRoute } from '#test/contract.js'
import * as auth from '#shared/api/auth.js'
import { HELPERS } from '#shared/server-helpers.js'
import * as helpers from '../server/utils/helpers.js'
import { setConfig } from '../server/lib/config.js'
import { setLoader } from '../server/lib/adapters.js'
import { getCore, resetCore } from '../server/lib/core.js'
import { domainFromHost, fullLogin, FULL_ADDRESS_NEEDED } from '../server/lib/login-name.js'
import { fakeBackend, PASSWORD, tempDir } from './helpers.js'

for (const k of HELPERS) globalThis[k] = helpers[k]
const loginRoute = (await import('../server/api/auth/login.post.js')).default

describe('domainFromHost', () => {
  it.each([
    ['example.com', 'example.com'],
    ['Example.COM', 'example.com'],
    ['www.example.com', 'example.com'],
    ['webmail.example.com', 'example.com'],
    ['mail.example.org', 'example.org'],
    ['www.example.com:8443', 'example.com'],
    ['example.com.', 'example.com'],
    ['mx.example.net', 'mx.example.net'],
    ['www.com', 'www.com'],
    ['127.0.0.1:3111', ''],
    ['10.0.0.5', ''],
    ['[::1]:3000', ''],
    ['localhost:3000', ''],
    ['app.localhost', ''],
    ['intranet', ''],
    ['', ''],
    [undefined, ''],
    ['bad_host!.example.com', '']
  ])('%s -> %s', (host, domain) => {
    expect(domainFromHost(host)).toBe(domain)
  })
})

describe('fullLogin', () => {
  it('adds the host domain to a bare name', () => {
    expect(fullLogin('Jo', { host: 'www.Example.com' })).toBe('jo@example.com')
  })
  it('leaves a full address as it is, lowercased', () => {
    expect(fullLogin(' Jo@Other.example ', { host: 'example.com', loginDomain: 'x.example' })).toBe('jo@other.example')
  })
  it('falls back to loginDomain when the host has no domain', () => {
    expect(fullLogin('jo', { host: '127.0.0.1:3111', loginDomain: 'Example.org' })).toBe('jo@example.org')
    expect(fullLogin('jo', { host: 'example.com', loginDomain: 'example.org' })).toBe('jo@example.com')
  })
  it('asks for the full address when there is no domain', () => {
    for (const host of ['127.0.0.1', 'localhost', '', undefined]) {
      expect(() => fullLogin('jo', { host })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST', field: 'email', message: FULL_ADDRESS_NEEDED }))
    }
  })
  it('refuses something that is not an address', () => {
    expect(() => fullLogin('a@@b', { host: 'example.com' })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }))
    expect(() => fullLogin('a@', { host: 'example.com' })).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }))
  })
})

describe('POST /api/auth/login with a bare user name', () => {
  let tmp, log, authLog
  const config = extra => setConfig({ backend: 'fake', dataDir: join(tmp.dir, 'data'), uploadDir: join(tmp.dir, 'up'), authLog, ...extra })

  beforeEach(async () => {
    await resetCore()
    tmp = tempDir()
    authLog = join(tmp.dir, 'auth.log')
    log = []
    config()
    setLoader('fake', async () => fakeBackend(log))
  })
  afterEach(async () => {
    await resetCore()
    setConfig(null)
    setLoader()
    tmp.remove()
  })

  const login = (email, headers = {}, password = PASSWORD) =>
    callRoute(auth.login, loginRoute, { body: { email, password }, headers })

  it('signs in as name@site', async () => {
    const res = await login('Jo', { host: 'www.example.com:443' })
    expect(res.status).toBe(200)
    expect(res.body.user).toBe('jo@example.com')
    expect(log[0].user).toBe('jo@example.com')
  })

  it('ignores X-Forwarded-Host', async () => {
    const res = await login('jo', { host: 'example.com', 'x-forwarded-host': 'evil.example' })
    expect(res.body.user).toBe('jo@example.com')
  })

  it('on an IP or localhost host without loginDomain, asks for the full address', async () => {
    for (const host of ['127.0.0.1:3111', 'localhost']) {
      const res = await login('jo', { host })
      expect(res.status).toBe(400)
      expect(res.body.error).toEqual({ code: 'BAD_REQUEST', message: FULL_ADDRESS_NEEDED, field: 'email' })
    }
    expect(log).toEqual([])
  })

  it('uses loginDomain when the host has none', async () => {
    config({ loginDomain: 'example.org' })
    const res = await login('jo', { host: '127.0.0.1:3111' })
    expect(res.body.user).toBe('jo@example.org')
  })

  it('a full address works as before', async () => {
    const res = await login('Jo@Example.net', { host: 'example.com' })
    expect(res.body.user).toBe('jo@example.net')
  })

  it('the bare and full forms share one rate limit and one log name', async () => {
    for (let i = 0; i < 3; i++) await login('jo', { host: 'example.com', 'x-forwarded-for': `10.0.0.${i}` }, 'bad')
    for (let i = 3; i < 5; i++) await login('jo@example.com', { host: 'example.com', 'x-forwarded-for': `10.0.0.${i}` }, 'bad')
    expect((await login('JO', { host: 'www.example.com', 'x-forwarded-for': '10.0.1.1' })).status).toBe(429)
    expect((await login('jo@example.com', { 'x-forwarded-for': '10.0.1.2' })).status).toBe(429)
    const lines = readFileSync(authLog, 'utf8').trim().split('\n')
    expect(lines.every(l => l.includes('[LOGIN_ERROR] jo@example.com '))).toBe(true)
    expect(getCore().limiter.blocked(['user:jo@example.com'])).toBe(true)
  })
})
