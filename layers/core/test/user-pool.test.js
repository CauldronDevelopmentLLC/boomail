// Shared mail connections per user, on the committed fake backend wrapped
// in a connection counter that refuses connections over a per-user limit,
// like Dovecot's mail_max_userip_connections (10).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { join } from 'node:path'
import { callRoute } from '#test/contract.js'
import * as auth from '#shared/api/auth.js'
import * as foldersApi from '#shared/api/folders.js'
import { HELPERS } from '#shared/server-helpers.js'
import { BoomailError } from '#shared/errors.js'
import { testMessage } from '#shared/adapters.js'
import * as helpers from '../server/utils/helpers.js'
import { setConfig } from '../server/lib/config.js'
import { setLoader } from '../server/lib/adapters.js'
import { getCore, resetCore } from '../server/lib/core.js'
import { LIMIT_MESSAGE, isConnectionLimit } from '../server/lib/auth.js'
import { createUserPool } from '../server/lib/user-pool.js'
import * as fake from '../server/adapters/fake/index.js'
import { tempDir, sidCookie } from './helpers.js'

for (const k of HELPERS) globalThis[k] = helpers[k]
const route = async p => (await import(p)).default
const loginRoute = await route('../server/api/auth/login.post.js')
const logoutRoute = await route('../server/api/auth/logout.post.js')
const foldersRoute = await route('../server/api/folders.get.js')

const USER = 'test@example.com'

// The fake backend, counting live connections per user: one per MailStore
// or SieveStore and one per watch (IDLE). Over the limit, a login answers
// like Dovecot: NO [LIMIT] (the IMAP client maps it to MAIL_SERVER).
function countingBackend({ world, limit = 10 }) {
  const live = new Map()
  const peak = new Map()
  const created = []
  const up = user => {
    const n = (live.get(user) || 0) + 1
    if (n > limit) {
      throw new BoomailError('MAIL_SERVER', 'LOGIN: [LIMIT] Maximum number of connections from user+IP exceeded (mail_max_userip_connections=10)',
        { detail: { imap: 'NO', code: 'LIMIT', text: 'Maximum number of connections from user+IP exceeded' } })
    }
    live.set(user, n)
    peak.set(user, Math.max(peak.get(user) || 0, n))
  }
  const down = user => live.set(user, live.get(user) - 1)

  function counted(user, store) {
    let closed = false
    return new Proxy(store, {
      get(target, name) {
        if (name === 'close') {
          return async () => {
            if (!closed) { closed = true; down(user) }
            return target.close()
          }
        }
        if (name === 'watch') {
          return async (folder, listener) => {
            up(user)
            let h
            try { h = await target.watch(folder, listener) } catch (err) { down(user); throw err }
            let stopped = false
            return { stop: async () => { if (!stopped) { stopped = true; down(user) } return h.stop() } }
          }
        }
        return target[name]
      }
    })
  }

  const mod = {
    async createMailStore({ user, password }) {
      const s = await fake.createMailStore({ user, password, config: { world } })
      up(user)
      created.push({ kind: 'mailStore', user, password })
      return counted(user, s)
    },
    async createSieveStore({ user, password }) {
      const s = await fake.createSieveStore({ user, password, config: { world } })
      up(user)
      created.push({ kind: 'sieve', user, password })
      return counted(user, s)
    },
    createSubmitter: ({ user, password }) => fake.createSubmitter({ user, password, config: { world } })
  }
  return { mod, live: u => live.get(u) || 0, peak: u => peak.get(u) || 0, created, fill: n => live.set(USER, n) }
}

let tmp, world, backend

beforeEach(async () => {
  await resetCore()
  tmp = tempDir()
  setConfig({ backend: 'fake', dataDir: join(tmp.dir, 'data'), uploadDir: join(tmp.dir, 'up'), authLog: join(tmp.dir, 'auth.log') })
  world = fake.createFakeWorld()
  backend = countingBackend({ world })
  setLoader('fake', async () => backend.mod)
})

afterEach(async () => {
  await resetCore()
  setConfig(null)
  setLoader()
  tmp.remove()
})

const login = (password = 'test') => callRoute(auth.login, loginRoute, { body: { email: USER, password } })
const eventFor = cookie => ({ context: {}, headers: new Headers({ cookie }), node: { req: { headers: { cookie } } } })
const settle = () => new Promise(r => setTimeout(r, 0))

describe('shared connections per user', () => {
  it('15 logins with a notify watch each stay under the limit of 10', async () => {
    const cookies = []
    const seen = []
    const stops = []
    for (let i = 0; i < 15; i++) {
      const res = await login()
      expect(res.status, `login ${i + 1}`).toBe(200)
      const cookie = sidCookie(res)
      cookies.push(cookie)
      const f = await callRoute(foldersApi.list, foldersRoute, { headers: { cookie } })
      expect(f.status).toBe(200)
      stops.push(await helpers.useMailStore(eventFor(cookie)).watch('INBOX', c => seen.push([i, c.type])))
      expect(await helpers.useSieve(eventFor(cookie)).listScripts()).toBeInstanceOf(Array)
    }
    await settle()
    // One MailStore, one SieveStore and one IDLE watch for all 15 sessions,
    // plus at most one short-lived login check.
    expect(backend.live(USER)).toBe(3)
    expect(backend.peak(USER)).toBeLessThanOrEqual(4)
    expect(getCore().sessions.pool.stats(USER)).toMatchObject({ sessions: 15, watches: { INBOX: 15 } })

    // One new message reaches every listener.
    fake.deliver(world, USER, testMessage({ subject: 'Fan out' }))
    await settle()
    expect(seen.filter(([, t]) => t === 'new').map(([i]) => i).sort((a, b) => a - b)).toEqual([...Array(15).keys()])

    // The watch stops with its last listener.
    for (const s of stops) await s.stop()
    await settle()
    expect(getCore().sessions.pool.stats(USER).watches).toEqual({})
    expect(backend.live(USER)).toBe(2)

    // The last logout closes the shared adapters.
    for (const cookie of cookies) expect((await callRoute(auth.logout, logoutRoute, { headers: { cookie } })).status).toBe(204)
    await settle()
    expect(backend.live(USER)).toBe(0)
    expect(getCore().sessions.pool.stats(USER)).toBe(null)
  })

  it('says "too many connections", not "wrong password", at the limit', async () => {
    backend.fill(10)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await login()
    expect(res.status).toBe(502)
    expect(res.body.error).toEqual({ code: 'MAIL_SERVER', message: LIMIT_MESSAGE })
    // Not a password failure: no fail2ban line and no rate-limit count.
    expect(err).not.toHaveBeenCalledWith(expect.stringContaining('[LOGIN_ERROR]'))
    backend.fill(0)
    expect((await login()).status).toBe(200)
  })

  it('a login with a new password ends the sessions that hold the old one', async () => {
    const first = sidCookie(await login('test'))
    const changes = []
    await helpers.useMailStore(eventFor(first)).watch('INBOX', c => changes.push(c.type))
    world.user(USER).password = 'new pw'

    // The old password no longer logs in, even with a session open.
    expect((await login('test')).body.error.code).toBe('AUTH_FAILED')

    const second = sidCookie(await login('new pw'))
    await settle()
    expect(backend.created.filter(c => c.kind === 'mailStore').map(c => c.password)).toEqual(['test', 'new pw'])
    // The old session ended, with its connection and watch.
    expect((await callRoute(foldersApi.list, foldersRoute, { headers: { cookie: first } })).status).toBe(401)
    expect(backend.live(USER)).toBe(1)
    expect(getCore().sessions.pool.stats(USER)).toMatchObject({ sessions: 1, watches: {} })
    expect((await callRoute(foldersApi.list, foldersRoute, { headers: { cookie: second } })).status).toBe(200)
    expect(backend.created.filter(c => c.kind === 'mailStore')).toHaveLength(2)
  })

  it('a login with the same password keeps the other sessions', async () => {
    const first = sidCookie(await login('test'))
    await login('test')
    expect((await callRoute(foldersApi.list, foldersRoute, { headers: { cookie: first } })).status).toBe(200)
  })

  it('updateSessionPassword makes the next connection use the new password', async () => {
    const cookie = sidCookie(await login('test'))
    world.user(USER).password = 'changed'
    await helpers.updateSessionPassword(eventFor(cookie), 'changed')
    expect((await callRoute(foldersApi.list, foldersRoute, { headers: { cookie } })).status).toBe(200)
    await helpers.useSieve(eventFor(cookie)).listScripts()
    await settle()
    expect(backend.created.map(c => `${c.kind}:${c.password}`)).toEqual(['mailStore:test', 'mailStore:changed', 'sieve:changed'])
    expect(backend.live(USER)).toBe(2)
  })

  it('an expired session releases its share', async () => {
    await login()
    const t = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(t + 9 * 3600 * 1000)
    await getCore().sessions.sweep()
    now.mockRestore()
    await settle()
    expect(backend.live(USER)).toBe(0)
  })
})

describe('user pool', () => {
  it('a failed watch can be tried again', async () => {
    let fail = true
    const store = {
      watch: async () => { if (fail) throw new BoomailError('NOT_FOUND', 'No folder.'); return { stop: async () => {} } },
      close: async () => {}
    }
    setLoader('fake', async () => ({ createMailStore: async () => store }))
    const pool = createUserPool()
    pool.join('a@b.co', 's1', 'pw')
    const m = pool.adapter('a@b.co', 'mailStore')
    await expect(m.watch('X', () => {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(pool.stats('a@b.co').watches).toEqual({})
    fail = false
    const h = await m.watch('X', () => {})
    expect(pool.stats('a@b.co').watches).toEqual({ X: 1 })
    await h.stop()
    await h.stop()
    expect(pool.stats('a@b.co').watches).toEqual({})
  })

  it('a stale wrapper refuses after the last session leaves', async () => {
    setLoader('fake', async () => ({ createMailStore: async () => ({ status: async () => ({}), close: async () => {} }) }))
    const pool = createUserPool()
    pool.join('a@b.co', 's1', 'pw')
    const m = pool.adapter('a@b.co', 'mailStore')
    await pool.leave('a@b.co', 's1')
    await expect(m.status('INBOX')).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
    expect(() => pool.adapter('a@b.co', 'mailStore')).toThrow()
  })

  it('isConnectionLimit knows Dovecot\'s reply', () => {
    expect(isConnectionLimit({ detail: { code: 'LIMIT' } })).toBe(true)
    expect(isConnectionLimit(new Error('NO [LIMIT] Maximum number of connections from user+IP exceeded'))).toBe(true)
    expect(isConnectionLimit(new Error('connect ECONNREFUSED'))).toBe(false)
  })
})
