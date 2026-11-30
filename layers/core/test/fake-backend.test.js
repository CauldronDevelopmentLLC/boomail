// Core on the committed fake backend (layers/core/server/adapters/fake):
// login, session, folders and logout through the real routes.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { callRoute } from '#test/contract.js'
import * as auth from '#shared/api/auth.js'
import * as sessionApi from '#shared/api/session.js'
import * as foldersApi from '#shared/api/folders.js'
import { HELPERS } from '#shared/server-helpers.js'
import * as helpers from '../server/utils/helpers.js'
import { setConfig } from '../server/lib/config.js'
import { resetCore } from '../server/lib/core.js'
import { tempDir, sidCookie } from './helpers.js'

for (const k of HELPERS) globalThis[k] = helpers[k]
const route = async p => (await import(p)).default
const loginRoute = await route('../server/api/auth/login.post.js')
const logoutRoute = await route('../server/api/auth/logout.post.js')
const sessionRoute = await route('../server/api/session.get.js')
const foldersRoute = await route('../server/api/folders.get.js')

const HAVE_FAKE = existsSync(new URL('../server/adapters/fake/index.js', import.meta.url))
let tmp

beforeEach(async () => {
  await resetCore()
  tmp = tempDir()
  setConfig({ backend: 'fake', dataDir: join(tmp.dir, 'data'), uploadDir: join(tmp.dir, 'up'), authLog: join(tmp.dir, 'auth.log') })
})
afterEach(async () => {
  await resetCore()
  setConfig(null)
  tmp.remove()
})

describe.skipIf(!HAVE_FAKE)('core on the fake backend', () => {
  it('signs in, lists folders and signs out', async () => {
    const res = await callRoute(auth.login, loginRoute, { body: { email: 'Test@Example.com', password: 'test' } })
    expect(res.status).toBe(200)
    expect(res.body.user).toBe('test@example.com')
    const cookie = sidCookie(res)
    const s = await callRoute(sessionApi.get, sessionRoute, { headers: { cookie } })
    expect(s.body.user).toBe('test@example.com')
    const f = await callRoute(foldersApi.list, foldersRoute, { headers: { cookie } })
    expect(f.status).toBe(200)
    expect(f.body.folders.some(x => x.role === 'inbox')).toBe(true)
    expect((await callRoute(auth.logout, logoutRoute, { headers: { cookie } })).status).toBe(204)
    expect((await callRoute(sessionApi.get, sessionRoute, { headers: { cookie } })).status).toBe(401)
  })

  it('refuses a wrong password', async () => {
    const res = await callRoute(auth.login, loginRoute, { body: { email: 'test@example.com', password: 'nope' } })
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('AUTH_FAILED')
  })

  it('checkLogin works against the fake', async () => {
    expect(await helpers.checkLogin({ user: 'ann@example.com', password: 'ann' })).toBe(true)
    expect(await helpers.checkLogin({ user: 'ann@example.com', password: 'x' })).toBe(false)
  })
})
