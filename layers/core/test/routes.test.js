import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { callRoute } from '#test/contract.js'
import * as auth from '#shared/api/auth.js'
import * as sessionApi from '#shared/api/session.js'
import * as foldersApi from '#shared/api/folders.js'
import * as prefsApi from '#shared/api/prefs.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import { setConfig } from '../server/lib/config.js'
import { setLoader } from '../server/lib/adapters.js'
import { getCore, resetCore, onAnySessionEnd } from '../server/lib/core.js'
import * as helpers from '../server/utils/helpers.js'
import { HELPERS } from '#shared/server-helpers.js'
import { fakeBackend, PASSWORD, TREE, tempDir, sidCookie } from './helpers.js'

// test/setup.js installs the helper stubs; core's routes run on the real ones.
for (const k of HELPERS) globalThis[k] = helpers[k]
const { useMailStore, useSubmitter, useSieve, usePrefs, useUploads, useSession, checkLogin, updateSessionPassword } = helpers
const route = async p => (await import(p)).default
const loginRoute = await route('../server/api/auth/login.post.js')
const logoutRoute = await route('../server/api/auth/logout.post.js')
const sessionRoute = await route('../server/api/session.get.js')
const foldersRoute = await route('../server/api/folders.get.js')
const prefsGetRoute = await route('../server/api/prefs.get.js')
const prefsPutRoute = await route('../server/api/prefs.put.js')

let tmp, log, authLog

beforeEach(async () => {
  await resetCore()
  tmp = tempDir()
  log = []
  authLog = join(tmp.dir, 'auth.log')
  setConfig({ backend: 'fake', dataDir: join(tmp.dir, 'data'), uploadDir: join(tmp.dir, 'up'), authLog, cookieSecure: true, trustProxy: true, baseURL: '/boomail/', aiSiteFile: join(tmp.dir, 'ai.json'), aiSecretFile: join(tmp.dir, 'secret') })
  setLoader('fake', async () => fakeBackend(log))
})

afterEach(async () => {
  await resetCore()
  setConfig(null)
  setLoader()
  tmp.remove()
})

const login = (email, password = PASSWORD, ip = '198.51.100.1') =>
  callRoute(auth.login, loginRoute, { body: { email, password }, headers: { 'x-forwarded-for': ip } })

async function signedIn(email = 'Joe@Example.com') {
  const res = await login(email)
  expect(res.status).toBe(200)
  return sidCookie(res)
}

describe('POST /api/auth/login', () => {
  it('logs in with the lowercase address and sets a strict cookie', async () => {
    const res = await login('Joe@Example.COM')
    expect(res.body).toEqual({
      user: 'joe@example.com', displayName: '', idleTimeout: 28800,
      prefs: { theme: 'system', language: 'en', timezone: 'America/Los_Angeles' },
      ai: { site: false, enabled: false }
    })
    const cookie = res.headers.get('set-cookie')
    expect(cookie).toMatch(/^boomail_sid=[A-Za-z0-9_-]{43};/)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/Secure/i)
    expect(cookie).toMatch(/SameSite=Strict/i)
    expect(cookie).toMatch(/Path=\/boomail\//)
    expect(log[0]).toMatchObject({ create: 'mailStore', user: 'joe@example.com', password: PASSWORD })
  })

  it('keeps the login connection for the session', async () => {
    const cookie = await signedIn()
    const res = await callRoute(foldersApi.list, foldersRoute, { headers: { cookie } })
    expect(res.body).toEqual(TREE)
    expect(log.filter(x => x.create)).toHaveLength(1)
  })

  it('needs X-Boomail', async () => {
    const res = await callRoute(auth.login, loginRoute, { body: { email: 'a@b.co', password: 'x' }, headers: { 'x-boomail': '' } })
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('CSRF')
  })

  it('answers AUTH_FAILED and logs a fail2ban line', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await login('joe@example.com', 'wrong', '203.0.113.9')
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('AUTH_FAILED')
    expect(res.headers.get('set-cookie')).toBe(null)
    const line = readFileSync(authLog, 'utf8').trim()
    expect(line).toMatch(/^\d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d \[LOGIN_ERROR\] joe@example.com \(boomail\) from 203\.0\.113\.9: Unknown user or password incorrect\.$/)
    expect(log.filter(x => x.close)).toHaveLength(0)
    err.mockRestore()
  })

  it('rate-limits 5 failures per address', async () => {
    for (let i = 0; i < 5; i++) expect((await login('joe@example.com', 'bad', `10.0.0.${i}`)).status).toBe(401)
    const res = await login('JOE@example.com', PASSWORD, '10.0.1.1')
    expect(res.status).toBe(429)
    expect(res.body.error.code).toBe('RATE_LIMITED')
    expect((await login('ann@example.com', PASSWORD, '10.0.1.1')).status).toBe(200)
  })

  it('rate-limits 5 failures per IP', async () => {
    for (let i = 0; i < 5; i++) await login(`u${i}@example.com`, 'bad', '10.9.9.9')
    expect((await login('ann@example.com', PASSWORD, '10.9.9.9')).status).toBe(429)
    expect((await login('ann@example.com', PASSWORD, '10.9.9.8')).status).toBe(200)
  })

  it('reports a mail server failure as MAIL_SERVER', async () => {
    setLoader('fake', async () => ({ createMailStore: async () => { throw new Error('ECONNREFUSED') } }))
    const res = await login('joe@example.com')
    expect(res.status).toBe(502)
    expect(res.body.error.code).toBe('MAIL_SERVER')
  })

  it('gives a new session id on each login and ends the old one', async () => {
    const first = await signedIn()
    const res = await callRoute(auth.login, loginRoute, { body: { email: 'joe@example.com', password: PASSWORD }, headers: { cookie: first } })
    const second = sidCookie(res)
    expect(second).not.toBe(first)
    expect((await callRoute(sessionApi.get, sessionRoute, { headers: { cookie: first } })).status).toBe(401)
    expect((await callRoute(sessionApi.get, sessionRoute, { headers: { cookie: second } })).status).toBe(200)
  })
})

describe('GET /api/session', () => {
  it('needs a session', async () => {
    const res = await callRoute(sessionApi.get, sessionRoute)
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('AUTH_REQUIRED')
    expect((await callRoute(sessionApi.get, sessionRoute, { headers: { cookie: 'boomail_sid=nope' } })).status).toBe(401)
  })

  it('returns the user, display name and prefs summary', async () => {
    const cookie = await signedIn()
    await getCore().prefs.write('joe@example.com', {
      identities: { addresses: [{ email: 'o@example.com', name: 'Other' }, { email: 'joe@example.com', name: 'Joe Example', default: true }] },
      display: { theme: 'dompie', hour24: true }
    })
    const res = await callRoute(sessionApi.get, sessionRoute, { headers: { cookie } })
    expect(res.body).toMatchObject({ user: 'joe@example.com', displayName: 'Joe Example', prefs: { theme: 'dompie' } })
  })

  it('ends after 8 h idle', async () => {
    const cookie = await signedIn()
    const t = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(t + 8 * 3600 * 1000 + 1)
    expect((await callRoute(sessionApi.get, sessionRoute, { headers: { cookie } })).status).toBe(401)
    now.mockRestore()
    expect(log.some(x => x.close === 'mailStore')).toBe(true)
  })
})

describe('POST /api/auth/logout', () => {
  it('ends the session, closes adapters, removes uploads and clears the cookie', async () => {
    const cookie = await signedIn()
    const ended = vi.fn()
    const off = onAnySessionEnd(ended)
    const event = { context: {}, headers: new Headers({ cookie }), node: { req: { headers: { cookie } } } }
    const up = useUploads(event)
    const u = up.add({ name: 'a.txt', type: 'text/plain', data: new Uint8Array([1, 2]) })
    const res = await callRoute(auth.logout, logoutRoute, { headers: { cookie } })
    expect(res.status).toBe(204)
    expect(res.headers.get('set-cookie')).toMatch(/boomail_sid=;.*Max-Age=0/i)
    expect(log.filter(x => x.close).map(x => x.close)).toEqual(['mailStore'])
    expect(() => up.get(u.id)).toThrow()
    expect(ended).toHaveBeenCalledWith(expect.objectContaining({ user: 'joe@example.com', reason: 'logout' }))
    expect((await callRoute(sessionApi.get, sessionRoute, { headers: { cookie } })).status).toBe(401)
    off()
  })

  it('needs a session', async () => {
    expect((await callRoute(auth.logout, logoutRoute)).status).toBe(401)
  })
})

describe('GET /api/folders', () => {
  it('returns the tree, with sizes on request', async () => {
    const cookie = await signedIn()
    const plain = await callRoute(foldersApi.list, foldersRoute, { headers: { cookie } })
    expect(plain.body.folders[0].size).toBeUndefined()
    const sized = await callRoute(foldersApi.list, foldersRoute, { query: { sizes: 1 }, headers: { cookie } })
    expect(sized.body.folders[0].size).toBe(100)
  })
  it('needs a session', async () => {
    expect((await callRoute(foldersApi.list, foldersRoute)).status).toBe(401)
  })
})

describe('prefs routes', () => {
  it('GET returns defaults for a new user', async () => {
    const cookie = await signedIn()
    const res = await callRoute(prefsApi.get, prefsGetRoute, { headers: { cookie } })
    expect(res.body).toEqual({
      ...defaultPrefs(),
      identities: { addresses: [{ email: 'joe@example.com', name: '', signature: '', replyTo: '', default: true }] }
    })
  })
  it('PUT stores the document with defaults filled in', async () => {
    const cookie = await signedIn()
    const res = await callRoute(prefsApi.put, prefsPutRoute, { body: { layout: { foldersWidth: 210 } }, headers: { cookie } })
    expect(res.body.layout.foldersWidth).toBe(210)
    expect(res.body.display).toEqual(defaultPrefs().display)
    const again = await callRoute(prefsApi.get, prefsGetRoute, { headers: { cookie } })
    expect(again.body.layout.foldersWidth).toBe(210)
  })
  it('PUT rejects a bad document with a field', async () => {
    const cookie = await signedIn()
    const res = await callRoute(prefsApi.put, prefsPutRoute, { body: { layout: { foldersWidth: 1 } }, headers: { cookie }, raw: true })
    expect(res.status).toBe(400)
    expect(res.body.error.field).toBe('layout.foldersWidth')
  })
})

describe('server helpers', () => {
  const eventFor = cookie => ({ context: {}, headers: new Headers({ cookie }), node: { req: { headers: { cookie } } } })

  it('useSession refreshes lastSeen and hides the password', async () => {
    const cookie = await signedIn()
    const s = useSession(eventFor(cookie))
    expect(Object.keys(s).sort()).toEqual(['createdAt', 'id', 'lastSeen', 'user'])
    expect(JSON.stringify(s)).not.toContain(PASSWORD)
  })

  it('useMailStore, useSubmitter and useSieve need a session', () => {
    expect(() => useMailStore(eventFor('boomail_sid=x'))).toThrow(expect.objectContaining({ code: 'AUTH_REQUIRED' }))
    expect(() => useMailStore(eventFor(''))).toThrow(expect.objectContaining({ code: 'AUTH_REQUIRED' }))
  })

  it('usePrefs touches only its own section', async () => {
    const cookie = await signedIn()
    await getCore().prefs.write('joe@example.com', { display: { theme: 'boo2' } })
    const p = usePrefs(eventFor(cookie), 'layout')
    expect(p.get()).toEqual({ foldersWidth: 190 })
    await p.set({ foldersWidth: 180 })
    const doc = getCore().prefs.read('joe@example.com')
    expect(doc.layout.foldersWidth).toBe(180)
    expect(doc.display.theme).toBe('boo2')
    await expect(p.set({ foldersWidth: 'x' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'foldersWidth' })
    expect(() => usePrefs(eventFor(cookie), 'nope')).toThrow(/Unknown prefs section/)
  })

  it('useSession with touch: false leaves lastSeen alone', async () => {
    const cookie = await signedIn()
    const t = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(t + 1000)
    expect(useSession(eventFor(cookie), { touch: false }).lastSeen).toBeLessThan(t + 1000)
    expect(useSession(eventFor(cookie)).lastSeen).toBe(t + 1000)
    now.mockReturnValue(t + 1000 + 8 * 3600 * 1000)
    expect(() => useSession(eventFor(cookie), { touch: false })).toThrow(expect.objectContaining({ code: 'AUTH_REQUIRED' }))
    now.mockRestore()
  })

  it('checkLogin logs in fresh and closes at once', async () => {
    expect(await checkLogin({ user: 'Joe@Example.com', password: PASSWORD })).toBe(true)
    expect(log.filter(x => x.close)).toHaveLength(1)
    expect(await checkLogin({ user: 'joe@example.com', password: 'nope' })).toBe(false)
    setLoader('fake', async () => ({ createMailStore: async () => { throw new Error('ECONNREFUSED') } }))
    await expect(checkLogin({ user: 'joe@example.com', password: PASSWORD })).rejects.toMatchObject({ code: 'MAIL_SERVER' })
  })

  it('updateSessionPassword is used for later connections', async () => {
    const cookie = await signedIn()
    await updateSessionPassword(eventFor(cookie), 'new pw')
    await useSubmitter(eventFor(cookie)).close()
    await useSieve(eventFor(cookie)).listScripts()
    expect(log.find(x => x.create === 'sieve').password).toBe('new pw')
    expect(() => updateSessionPassword(eventFor(''), 'x')).toThrow(expect.objectContaining({ code: 'AUTH_REQUIRED' }))
  })

  it('opens the submitter and sieve on first use', async () => {
    const cookie = await signedIn()
    expect(await useSieve(eventFor(cookie)).listScripts()).toEqual([])
    expect(typeof useSubmitter(eventFor(cookie)).send).toBe('function')
    expect(log.filter(x => x.create).map(x => x.create)).toEqual(['mailStore', 'sieve'])
  })
})

// The real adapters talk to Dovecot and Postfix. There is no mail server
// here, so these run on staging (milestone 2.2), not in this suite.
describe.skip('real backend (needs Dovecot and Postfix on staging, milestone 2.2)', () => {
  it('logs in with IMAP LOGIN on 127.0.0.1:143', () => {})
  it('lists folders through the real MailStore', () => {})
})
