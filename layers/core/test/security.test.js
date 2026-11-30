// Security fixes before staging: client IP behind Apache, the login rate
// limit under parallel tries, sessions after a password change, the 7-day
// session lifetime, the JSON body cap, and clearing old uploads at start.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { join } from 'node:path'
import { mkdirSync, writeFileSync, symlinkSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { createApp, createRouter, defineEventHandler, toWebHandler } from 'h3'
import { callRoute } from '#test/contract.js'
import * as auth from '#shared/api/auth.js'
import * as sessionApi from '#shared/api/session.js'
import * as prefsApi from '#shared/api/prefs.js'
import { HELPERS } from '#shared/server-helpers.js'
import { BoomailError, isBoomailError } from '#shared/errors.js'
import { stubAdapter } from '#shared/server-helpers.js'
import { MAIL_STORE } from '#shared/adapters.js'
import * as helpers from '../server/utils/helpers.js'
import { setConfig } from '../server/lib/config.js'
import { setLoader } from '../server/lib/adapters.js'
import { getCore, resetCore } from '../server/lib/core.js'
import { MAX_PENDING_PER_USER, MAX_PENDING_TOTAL } from '../server/lib/auth.js'
import { readJsonBody, DEFAULT_MAX_BODY } from '../server/lib/body.js'
import { clearUploadRoot } from '../server/lib/uploads.js'
import { createRateLimiter } from '../server/lib/rate-limit.js'
import { fakeBackend, PASSWORD, tempDir, sidCookie } from './helpers.js'

for (const k of HELPERS) globalThis[k] = helpers[k]
const route = async p => (await import(p)).default
const loginRoute = await route('../server/api/auth/login.post.js')
const sessionRoute = await route('../server/api/session.get.js')
const prefsPutRoute = await route('../server/api/prefs.put.js')

let tmp, authLog

beforeEach(async () => {
  await resetCore()
  tmp = tempDir()
  authLog = join(tmp.dir, 'auth.log')
  setConfig({ backend: 'fake', dataDir: join(tmp.dir, 'data'), uploadDir: join(tmp.dir, 'up'), authLog, trustProxy: true })
  setLoader('fake', async () => fakeBackend())
})

afterEach(async () => {
  await resetCore()
  setConfig(null)
  setLoader()
  tmp.remove()
  vi.restoreAllMocks()
})

const login = (email, password, headers = {}) =>
  callRoute(auth.login, loginRoute, { body: { email, password }, headers })

describe('client IP behind Apache', () => {
  it('uses the last X-Forwarded-For entry, so a spoofed first entry changes nothing', async () => {
    for (let i = 0; i < 5; i++) {
      // The client sends "X-Forwarded-For: 1.1.1.<i>"; Apache appends the real address.
      const res = await login(`u${i}@example.com`, 'bad', { 'x-forwarded-for': `1.1.1.${i}, 203.0.113.7` })
      expect(res.status).toBe(401)
    }
    const res = await login('ann@example.com', PASSWORD, { 'x-forwarded-for': '9.9.9.9, 203.0.113.7' })
    expect(res.status).toBe(429)
    const lines = readFileSync(authLog, 'utf8').trim().split('\n')
    expect(lines.every(l => l.includes('from 203.0.113.7:'))).toBe(true)
    expect(lines.some(l => l.includes('1.1.1.'))).toBe(false)
  })

  it('ignores X-Forwarded-For without trustProxy', async () => {
    setConfig({ backend: 'fake', dataDir: join(tmp.dir, 'data'), uploadDir: join(tmp.dir, 'up'), authLog, trustProxy: false })
    await login('a@example.com', 'bad', { 'x-forwarded-for': '203.0.113.7' })
    expect(readFileSync(authLog, 'utf8')).not.toContain('203.0.113.7')
  })
})

describe('login rate limit under parallel tries', () => {
  // A backend whose logins wait until release() so tries pile up.
  function gatedBackend() {
    let open
    const gate = new Promise(r => { open = r })
    const calls = []
    setLoader('fake', async () => ({
      async createMailStore({ user, password }) {
        calls.push(user)
        await gate
        if (password !== PASSWORD) throw new BoomailError('AUTH_FAILED', 'NO')
        return stubAdapter(MAIL_STORE, { status: async () => ({ total: 0, unseen: 0, uidValidity: 1, uidNext: 1 }) })
      }
    }))
    return { calls, release: () => open() }
  }

  const statuses = rs => rs.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {})

  it('500 parallel guesses for one address: at most 3 reach the mail server', async () => {
    const g = gatedBackend()
    const all = Array.from({ length: 500 }, (_, i) => login('victim@example.com', `guess${i}`, { 'x-forwarded-for': `10.1.${i >> 8}.${i & 255}` }))
    await new Promise(r => setTimeout(r, 20))
    expect(g.calls.length).toBe(MAX_PENDING_PER_USER)
    g.release()
    const out = statuses(await Promise.all(all))
    expect(out[401]).toBe(MAX_PENDING_PER_USER)
    expect(out[429]).toBe(500 - MAX_PENDING_PER_USER)
    // Two more failures reach the limit of 5; then the address is blocked.
    await login('victim@example.com', 'x', { 'x-forwarded-for': '10.9.0.1' })
    await login('victim@example.com', 'y', { 'x-forwarded-for': '10.9.0.2' })
    expect((await login('victim@example.com', PASSWORD, { 'x-forwarded-for': '10.9.0.3' })).status).toBe(429)
  })

  it('parallel guesses from one IP count before the mail server answers', async () => {
    const g = gatedBackend()
    const all = Array.from({ length: 40 }, (_, i) => login(`user${i}@example.com`, 'bad', { 'x-forwarded-for': '198.51.100.9' }))
    await new Promise(r => setTimeout(r, 20))
    expect(g.calls.length).toBe(5)
    g.release()
    const out = statuses(await Promise.all(all))
    expect(out).toEqual({ 401: 5, 429: 35 })
  })

  it('caps logins waiting at once in total', async () => {
    const g = gatedBackend()
    const all = Array.from({ length: 80 }, (_, i) => login(`user${i}@example.com`, PASSWORD, { 'x-forwarded-for': `10.2.0.${i}` }))
    await new Promise(r => setTimeout(r, 20))
    expect(g.calls.length).toBe(MAX_PENDING_TOTAL)
    g.release()
    const out = statuses(await Promise.all(all))
    expect(out).toEqual({ 200: MAX_PENDING_TOTAL, 429: 80 - MAX_PENDING_TOTAL })
    expect(getCore().limiter.pendingTotal).toBe(0)
  })

  it('a try that does not fail (server error, success) does not count', async () => {
    const rl = createRateLimiter({ max: 2 })
    const a = rl.begin(['k'])
    const b = rl.begin(['k'])
    expect(rl.blocked(['k'])).toBe(true)
    a.end()
    b.fail()
    b.end()
    b.end()
    expect(rl.pending('k')).toBe(0)
    expect(rl.blocked(['k'])).toBe(false)
    rl.begin(['k']).end()
    expect(rl.blocked(['k'])).toBe(false)
  })
})

describe('sessions and password changes', () => {
  const eventFor = cookie => ({ context: {}, headers: new Headers({ cookie }), node: { req: { headers: { cookie } } } })
  const alive = async cookie => (await callRoute(sessionApi.get, sessionRoute, { headers: { cookie } })).status === 200

  it('updateSessionPassword ends every other session of the user', async () => {
    const mine = sidCookie(await login('joe@example.com', PASSWORD))
    const stolen = sidCookie(await login('joe@example.com', PASSWORD))
    const other = sidCookie(await login('ann@example.com', PASSWORD))
    const ended = []
    getCore().sessions.onEnd(e => ended.push(e))
    await helpers.updateSessionPassword(eventFor(mine), 'new password')
    expect(await alive(mine)).toBe(true)
    expect(await alive(stolen)).toBe(false)
    expect(await alive(other)).toBe(true)
    expect(ended).toEqual([expect.objectContaining({ user: 'joe@example.com', reason: 'password' })])
    expect(getCore().sessions.pool.matches('joe@example.com', 'new password')).toBe(true)
  })

  it('a login with a different password ends the sessions that hold the old one', async () => {
    const log = []
    let current = 'old pw'
    setLoader('fake', async () => ({
      async createMailStore({ password }) {
        if (password !== current) throw new BoomailError('AUTH_FAILED', 'NO')
        log.push(password)
        return stubAdapter(MAIL_STORE, { status: async () => ({ total: 0, unseen: 0, uidValidity: 1, uidNext: 1 }), close: async () => {} })
      }
    }))
    const stolen = sidCookie(await login('joe@example.com', 'old pw'))
    current = 'new pw' // changed outside boomail
    const fresh = sidCookie(await login('joe@example.com', 'new pw'))
    expect(await alive(stolen)).toBe(false)
    expect(await alive(fresh)).toBe(true)
  })

  it('a session ends 7 days after login, however active', async () => {
    const t0 = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(t0)
    const cookie = sidCookie(await login('joe@example.com', PASSWORD))
    for (let h = 6; h < 7 * 24; h += 6) {
      now.mockReturnValue(t0 + h * 3600 * 1000)
      expect(await alive(cookie), `after ${h} h`).toBe(true)
    }
    now.mockReturnValue(t0 + 7 * 24 * 3600 * 1000)
    expect(await alive(cookie)).toBe(false)
  })
})

describe('JSON body cap', () => {
  it('refuses a big login body with 413 before reading it', async () => {
    const res = await callRoute(auth.login, loginRoute, {
      body: { email: 'a@example.com', password: 'x'.repeat(DEFAULT_MAX_BODY) }, raw: true
    })
    expect(res.status).toBe(413)
    expect(res.body.error.code).toBe('TOO_LARGE')
  })

  // A route that reads its body with the cap, called with a streamed body.
  async function post(body, headers = {}, max = 1000) {
    const app = createApp()
    const router = createRouter()
    router.post('/x', defineEventHandler(async event => {
      try {
        return { ok: true, body: await readJsonBody(event, max) }
      } catch (err) {
        if (!isBoomailError(err)) throw err
        return { code: err.code, status: err.status }
      }
    }))
    app.use(router.handler)
    const res = await toWebHandler(app)(new Request('http://localhost/x', { method: 'POST', body, headers, duplex: 'half' }))
    return res.json()
  }

  it('stops a streamed body without Content-Length once it passes the cap', async () => {
    let pulled = 0
    const stream = new ReadableStream({
      pull(c) {
        pulled++
        if (pulled > 100) return c.close()
        c.enqueue(new Uint8Array(500).fill(32))
      }
    })
    expect(await post(stream)).toEqual({ code: 'TOO_LARGE', status: 413 })
    expect(pulled).toBeLessThan(10)
  })

  it('refuses a Content-Length over the cap and reads small JSON', async () => {
    expect(await post('{}', { 'content-length': '5000' })).toEqual({ code: 'TOO_LARGE', status: 413 })
    expect(await post('{"a":1}', { 'content-type': 'application/json' })).toEqual({ ok: true, body: { a: 1 } })
    expect(await post('{bad', {})).toEqual({ code: 'BAD_REQUEST', status: 400 })
  })

  it('endpoints with big bodies get a larger cap; a route can set its own', async () => {
    const cookie = sidCookie(await login('joe@example.com', PASSWORD))
    // A 20,000-character signature of control characters is 120 KB as JSON
    // (each one is written \u0001); 50 addresses with one each is 6 MB, far
    // past the 64 KB default.
    const sig = '\u0001'.repeat(20000)
    const identities = { addresses: Array.from({ length: 50 }, (_, i) => ({ email: `j${i}@example.com`, name: 'Joe', signature: sig })) }
    expect(JSON.stringify({ identities }).length).toBeGreaterThan(6 * 1000 * 1000)
    const res = await callRoute(prefsApi.put, prefsPutRoute, { body: { identities }, headers: { cookie } })
    expect(res.status).toBe(200)

    const tight = helpers.defineApiRoute(prefsApi.put, ({ body }) => getCore().prefs.write('joe@example.com', body), { maxBody: 100 })
    const small = await callRoute(prefsApi.put, tight, { body: { identities }, headers: { cookie } })
    expect(small.status).toBe(413)
  })
})

describe('clearing uploads at start', () => {
  it('removes everything inside uploadDir, follows no symlinks', () => {
    const up = join(tmp.dir, 'up')
    const keep = join(tmp.dir, 'keep.txt')
    writeFileSync(keep, 'keep')
    mkdirSync(join(up, 'sessionA'), { recursive: true })
    writeFileSync(join(up, 'sessionA', 'u1'), 'x')
    writeFileSync(join(up, 'stray'), 'x')
    symlinkSync(tmp.dir, join(up, 'link'))
    expect(clearUploadRoot(up)).toBe(3)
    expect(readdirSync(up)).toEqual([])
    expect(existsSync(keep)).toBe(true)
    expect(clearUploadRoot(join(tmp.dir, 'missing'))).toBe(0)
  })

  it('refuses /, an empty path and a relative path', () => {
    expect(() => clearUploadRoot('/')).toThrow()
    expect(() => clearUploadRoot('/../')).toThrow()
    expect(() => clearUploadRoot('')).toThrow()
    expect(() => clearUploadRoot('  ')).toThrow()
    expect(() => clearUploadRoot(undefined)).toThrow()
    expect(() => clearUploadRoot('upload')).toThrow()
  })

  it('the server plugin clears the configured uploadDir', async () => {
    globalThis.defineNitroPlugin = fn => fn
    const up = join(tmp.dir, 'up')
    mkdirSync(join(up, 'old'), { recursive: true })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const plugin = (await import('../server/plugins/clear-uploads.js')).default
    plugin()
    expect(readdirSync(up)).toEqual([])
    expect(log).toHaveBeenCalled()
    setConfig({ backend: 'fake', uploadDir: '/' })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    plugin()
    expect(err.mock.calls[0][0]).toMatch(/not clearing uploads/)
  })
})
