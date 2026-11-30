// Phase 4 server parts of core on the real helpers: the AI site file, ai in
// the session summary, onSessionEnd, defineStreamRoute and useAiStore.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { callRoute, callStreamRoute } from '#test/contract.js'
import * as auth from '#shared/api/auth.js'
import * as sessionApi from '#shared/api/session.js'
import { chat } from '#shared/api/ai.js'
import { HELPERS, SESSION_END_REASONS } from '#shared/server-helpers.js'
import { BoomailError } from '#shared/errors.js'
import { setConfig } from '../server/lib/config.js'
import { setLoader } from '../server/lib/adapters.js'
import { getCore, resetCore, endAllSessionHooks } from '../server/lib/core.js'
import { getAiSite, loadAiSite, resetAiSite, aiSummary, aiEnabled } from '../server/lib/ai.js'
import { resetAiSecret } from '../server/lib/ai-secret.js'
import * as helpers from '../server/utils/helpers.js'
import { fakeBackend, PASSWORD, tempDir, sidCookie } from './helpers.js'

for (const k of HELPERS) globalThis[k] = helpers[k]
const { onSessionEnd, useAiStore, useAiSite, defineStreamRoute, useSession } = helpers
const loginRoute = (await import('../server/api/auth/login.post.js')).default
const logoutRoute = (await import('../server/api/auth/logout.post.js')).default
const sessionRoute = (await import('../server/api/session.get.js')).default

let tmp, siteFile

beforeEach(async () => {
  await resetCore()
  resetAiSite()
  resetAiSecret()
  tmp = tempDir('boomail-ai-server-')
  siteFile = join(tmp.dir, 'ai.json')
  const secret = join(tmp.dir, 'secret')
  writeFileSync(secret, randomBytes(32), { mode: 0o600 })
  setConfig({ backend: 'fake', dataDir: join(tmp.dir, 'data'), uploadDir: join(tmp.dir, 'up'), authLog: join(tmp.dir, 'auth.log'), cookieSecure: true, trustProxy: true, baseURL: '/boomail/', aiSiteFile: siteFile, aiSecretFile: secret })
  setLoader('fake', async () => fakeBackend([]))
})

afterEach(async () => {
  await resetCore()
  setConfig(null)
  setLoader()
  resetAiSite()
  resetAiSecret()
  tmp.remove()
})

const writeSite = doc => writeFileSync(siteFile, typeof doc === 'string' ? doc : JSON.stringify(doc))

async function signedIn(email = 'joe@example.com') {
  const res = await callRoute(auth.login, loginRoute, { body: { email, password: PASSWORD }, headers: { 'x-forwarded-for': '198.51.100.7' } })
  expect(res.status).toBe(200)
  const cookie = sidCookie(res)
  const event = { context: {}, headers: new Headers({ cookie }), node: { req: { headers: { cookie } } } }
  return { cookie, event, session: useSession(event), summary: res.body }
}

describe('AI site file', () => {
  it('missing means AI is off, quietly', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(getAiSite()).toEqual({ enabled: false })
    expect(err).not.toHaveBeenCalled()
    err.mockRestore()
  })

  it('a valid file is read with defaults filled in', () => {
    writeSite({ models: [{ id: 'meta/muse-ember', label: 'Fast', default: true }], authservId: 'mail.example.com' })
    const site = getAiSite()
    expect(site).toMatchObject({ enabled: true, provider: 'openrouter', efforts: ['low', 'medium', 'high'], pauseAfterToolCalls: 50, autoCompactAt: 0.8, dataCollection: 'deny', authservId: 'mail.example.com' })
    expect(site.models).toEqual([{ id: 'meta/muse-ember', label: 'Fast', default: true }])
    // Read once: a change needs a restart (or resetAiSite).
    writeSite({ enabled: false })
    expect(getAiSite().enabled).toBe(true)
    resetAiSite()
    expect(getAiSite().enabled).toBe(false)
  })

  it('callers get a copy', () => {
    writeSite({})
    getAiSite().models.length = 0
    expect(getAiSite().models).toHaveLength(3)
  })

  it.each([
    ['not JSON', '{ nope', /not JSON/],
    ['a bad field', { pauseAfterToolCalls: 0 }, /pauseAfterToolCalls/],
    ['two defaults', { models: [{ id: 'a/b', label: 'A', default: true }, { id: 'c/d', label: 'C', default: true }] }, /default/],
    ['a model twice', { models: [{ id: 'a/b', label: 'A', default: true }, { id: 'a/b', label: 'B' }] }, /twice/]
  ])('%s turns AI off and is logged', (_, doc, msg) => {
    const log = vi.fn()
    writeSite(doc)
    expect(loadAiSite(siteFile, log)).toEqual({ enabled: false })
    expect(log).toHaveBeenCalledWith(expect.stringMatching(msg))
  })
})

describe('session summary ai', () => {
  it('is off without the site file, even with prefs on and a key', async () => {
    const { cookie, event, summary } = await signedIn()
    expect(summary.ai).toEqual({ site: false, enabled: false })
    await getCore().prefs.setSection('joe@example.com', 'ai', { enabled: true })
    await useAiStore(event).setKey('sk-or-v1-abcdefgh')
    const res = await callRoute(sessionApi.get, sessionRoute, { headers: { cookie } })
    expect(res.body.ai).toEqual({ site: false, enabled: false })
  })

  it('site on: enabled needs prefs ai.enabled and a saved key', async () => {
    writeSite({})
    const { cookie, event, summary } = await signedIn()
    expect(summary.ai).toEqual({ site: true, enabled: false })
    const get = async () => (await callRoute(sessionApi.get, sessionRoute, { headers: { cookie } })).body.ai
    await getCore().prefs.setSection('joe@example.com', 'ai', { enabled: true })
    expect(await get()).toEqual({ site: true, enabled: false })
    await useAiStore(event).setKey('sk-or-v1-abcdefgh')
    expect(await get()).toEqual({ site: true, enabled: true })
    expect(aiEnabled('joe@example.com')).toBe(true)
    await getCore().prefs.setSection('joe@example.com', 'ai', { enabled: false })
    expect(await get()).toEqual({ site: true, enabled: false })
    await getCore().prefs.setSection('joe@example.com', 'ai', { enabled: true })
    await useAiStore(event).removeKey()
    expect(await get()).toEqual({ site: true, enabled: false })
  })

  it('site file with enabled false: site is false', () => {
    writeSite({ enabled: false })
    expect(aiSummary('a@b.co', { ai: { enabled: true } })).toEqual({ site: false, enabled: false })
  })
})

describe('useAiSite', () => {
  it('needs a session', () => {
    expect(() => useAiSite({ context: {}, node: { req: { headers: {} } } })).toThrow(BoomailError)
  })

  it('off for the site: defaults with enabled false', async () => {
    const { event } = await signedIn()
    const r = useAiSite(event)
    expect(r).toMatchObject({ site: false, enabled: false })
    expect(r.value).toMatchObject({ enabled: false, provider: 'openrouter', pauseAfterToolCalls: 50 })
    expect(r.value.models.filter(m => m.default)).toHaveLength(1)
  })

  it('on for the site; enabled once prefs are on and a key is saved', async () => {
    writeSite({ pauseAfterToolCalls: 20, authservId: 'mail.example.com' })
    const { event } = await signedIn()
    expect(useAiSite(event)).toMatchObject({ site: true, enabled: false, value: { enabled: true, pauseAfterToolCalls: 20, authservId: 'mail.example.com' } })
    await getCore().prefs.setSection('joe@example.com', 'ai', { enabled: true })
    expect(useAiSite(event).enabled).toBe(false)
    await useAiStore(event).setKey('sk-or-v1-abcdefgh')
    expect(useAiSite(event).enabled).toBe(true)
  })

  it('a bad site file is off', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    writeSite({ pauseAfterToolCalls: -1 })
    const { event } = await signedIn()
    expect(useAiSite(event)).toMatchObject({ site: false, enabled: false, value: { enabled: false } })
    err.mockRestore()
  })
})

describe('useAiStore', () => {
  it('needs a session, and is the session user\'s', async () => {
    expect(() => useAiStore({ context: {}, node: { req: { headers: {} } } })).toThrow(BoomailError)
    const joe = await signedIn('joe@example.com')
    const ann = await signedIn('ann@example.com')
    await useAiStore(joe.event).write('user', null, 'Joe notes')
    expect((await useAiStore(ann.event).read('user')).text).toBe('')
    expect((await useAiStore(joe.event).read('user')).text).toBe('Joe notes')
  })
})

describe('onSessionEnd', () => {
  it('runs once with signout on sign out', async () => {
    const { cookie, session } = await signedIn()
    const fn = vi.fn()
    onSessionEnd(session, fn)
    await callRoute(auth.logout, logoutRoute, { headers: { cookie } })
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('signout')
    expect(endAllSessionHooks()).toBe(0)
  })

  it('runs with expired after 8 h idle', async () => {
    const { cookie, session } = await signedIn()
    const fn = vi.fn()
    onSessionEnd(session, fn)
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 3600 * 1000 + 1)
    expect((await callRoute(sessionApi.get, sessionRoute, { headers: { cookie } })).status).toBe(401)
    now.mockRestore()
    expect(fn).toHaveBeenCalledWith('expired')
  })

  it('runs with expired when the sweep ends an idle session', async () => {
    const { session } = await signedIn()
    const fn = vi.fn()
    onSessionEnd(session, fn)
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 7 * 24 * 3600 * 1000 + 1)
    await getCore().sessions.sweep()
    now.mockRestore()
    expect(fn).toHaveBeenCalledWith('expired')
  })

  it('a password change ends the other sessions with signout', async () => {
    const a = await signedIn()
    const b = await signedIn()
    const fa = vi.fn()
    const fb = vi.fn()
    onSessionEnd(a.session, fa)
    onSessionEnd(b.session, fb)
    await helpers.updateSessionPassword(b.event, 'new pw')
    expect(fa).toHaveBeenCalledWith('signout')
    expect(fb).not.toHaveBeenCalled()
  })

  it('runs with restart at shutdown, only for its own session', async () => {
    const a = await signedIn('joe@example.com')
    const b = await signedIn('ann@example.com')
    const fa = vi.fn()
    const fb = vi.fn()
    onSessionEnd(a.session, fa)
    const off = onSessionEnd(b.session, fb)
    off()
    expect(endAllSessionHooks('restart')).toBe(1)
    expect(fa).toHaveBeenCalledWith('restart')
    expect(fb).not.toHaveBeenCalled()
    expect(SESSION_END_REASONS).toContain('restart')
  })

  it('off() stops it; several hooks run; one that throws does not stop the rest', async () => {
    const { cookie, session } = await signedIn()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const order = []
    onSessionEnd(session, () => { order.push(1); throw new Error('boom') })
    const off = onSessionEnd(session, () => order.push(2))
    onSessionEnd(session, () => order.push(3))
    off()
    await callRoute(auth.logout, logoutRoute, { headers: { cookie } })
    expect(order).toEqual([1, 3])
    err.mockRestore()
  })

  it('a session that already ended calls the hook with expired soon after', async () => {
    const { cookie, session } = await signedIn()
    await callRoute(auth.logout, logoutRoute, { headers: { cookie } })
    const fn = vi.fn()
    onSessionEnd(session, fn)
    expect(fn).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(fn).toHaveBeenCalledWith('expired')
    const fn2 = vi.fn()
    onSessionEnd(session, fn2)()
    await Promise.resolve()
    expect(fn2).not.toHaveBeenCalled()
  })

  it('needs a session and a function', () => {
    expect(() => onSessionEnd(null, () => {})).toThrow()
    expect(() => onSessionEnd({ id: 'x' })).toThrow()
  })
})

describe('defineStreamRoute', () => {
  const body = { chatId: 'c1', text: 'Hi' }

  it('streams checked events as text/event-stream', async () => {
    const { cookie } = await signedIn()
    let got
    const route = defineStreamRoute(chat, async ({ session, body: b, emit }) => {
      got = { user: session.user, body: b }
      emit('text', { delta: 'Hel' })
      emit('text', { delta: 'lo' })
      emit('stopped', { reason: 'user' })
    })
    const res = await callStreamRoute(chat, route, { body, headers: { cookie } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/)
    expect(res.headers.get('cache-control')).toMatch(/no-cache/)
    expect(res.headers.get('x-accel-buffering')).toBe('no')
    expect(res.events).toEqual([
      { event: 'text', data: { delta: 'Hel' } },
      { event: 'text', data: { delta: 'lo' } },
      { event: 'stopped', data: { reason: 'user' } }
    ])
    expect(got.user).toBe('joe@example.com')
    expect(got.body).toMatchObject({ chatId: 'c1', action: 'send', text: 'Hi' })
  })

  it('refuses without a session, without X-Boomail or with a bad body, as JSON', async () => {
    const handler = vi.fn()
    const route = defineStreamRoute(chat, handler)
    const none = await callStreamRoute(chat, route, { body })
    expect(none.status).toBe(401)
    expect(none.body.error.code).toBe('AUTH_REQUIRED')
    const { cookie } = await signedIn()
    const csrf = await callStreamRoute(chat, route, { body, headers: { cookie, 'x-boomail': '' } })
    expect(csrf.body.error.code).toBe('CSRF')
    const bad = await callStreamRoute(chat, route, { body: { chatId: '' }, headers: { cookie }, raw: true })
    expect(bad.status).toBe(400)
    expect(bad.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'chatId' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('closing the request aborts the signal with closed', async () => {
    const { cookie } = await signedIn()
    let reason
    let emitted
    const done = new Promise(resolve => {
      const route = defineStreamRoute(chat, async ({ emit, signal }) => {
        emit('text', { delta: 'one' })
        await new Promise(r => signal.addEventListener('abort', r))
        reason = signal.reason
        emitted = emit('text', { delta: 'two' })
        resolve()
      })
      callStreamRoute(chat, route, { body, headers: { cookie }, stopAfter: 1 }).then(res => {
        expect(res.events).toEqual([{ event: 'text', data: { delta: 'one' } }])
      })
    })
    await done
    expect(reason).toBe('closed')
    expect(emitted).toBe(false)
  })

  it('a thrown error becomes an error event; INTERNAL is logged without detail to the client', async () => {
    const { cookie } = await signedIn()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r1 = await callStreamRoute(chat, defineStreamRoute(chat, async ({ emit }) => {
      emit('text', { delta: 'x' })
      throw new BoomailError('AI_CREDIT', 'Out of OpenRouter credit.')
    }), { body, headers: { cookie } })
    expect(r1.events.at(-1)).toEqual({ event: 'error', data: { code: 'AI_CREDIT', message: 'Out of OpenRouter credit.' } })
    const r2 = await callStreamRoute(chat, defineStreamRoute(chat, async () => { throw new Error('secret detail') }), { body, headers: { cookie } })
    expect(r2.events).toEqual([{ event: 'error', data: { code: 'INTERNAL', message: 'Something went wrong.' } }])
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })

  it('a bad event is a bug: it throws in the handler', async () => {
    const { cookie } = await signedIn()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    let thrown
    const route = defineStreamRoute(chat, async ({ emit }) => {
      try { emit('text', { delta: '' }) } catch (e) { thrown = e }
      try { emit('nope', {}) } catch (e) { thrown = thrown && e }
    })
    await callStreamRoute(chat, route, { body, headers: { cookie } })
    expect(thrown?.message).toMatch(/unknown event nope/)
    err.mockRestore()
  })

  it('needs a streaming endpoint', () => {
    expect(() => defineStreamRoute(sessionApi.get, () => {})).toThrow(/streaming endpoint/)
  })
})

describe('AI files live under the data dir', () => {
  it('useAiStore writes to <dataDir>/users/<address>/ai', async () => {
    const { event } = await signedIn('Joe@Example.com')
    await useAiStore(event).write('instructions', null, 'Short answers.')
    expect(readFileSync(join(tmp.dir, 'data', 'users', 'joe@example.com', 'ai', 'instructions.md'), 'utf8')).toBe('Short answers.')
  })
})
