// Contract tests: POST /api/password against shared/api/password.js.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { callRoute, setServerStubs } from '#test/contract.js'
import { change } from '#shared/api/password.js'
import handler from '../server/api/password.post.js'
import { createPasswordService, createFakePasswordRunner, setPasswordService } from '../server/lib/password.js'

describe('POST /api/password', () => {
  let runner
  beforeEach(() => {
    setServerStubs({ user: 'joe@example.com' })
    runner = createFakePasswordRunner()
    setPasswordService(createPasswordService({ runner, login: async (u, p) => u === 'joe@example.com' && p === 'old-secret' }))
  })
  afterEach(() => setPasswordService(null))

  it('changes the password and returns 204', async () => {
    const res = await callRoute(change, handler, { body: { current: 'old-secret', next: 'new-secret' } })
    expect(res.status).toBe(204)
    expect(runner.passwords.get('joe@example.com')).toBe('new-secret')
  })

  it('answers PASSWORD_WRONG with field current', async () => {
    const res = await callRoute(change, handler, { body: { current: 'nope', next: 'new-secret' } })
    expect(res.status).toBe(422)
    expect(res.body.error).toMatchObject({ code: 'PASSWORD_WRONG', field: 'current' })
    expect(runner.passwords.size).toBe(0)
  })

  it('answers PASSWORD_WEAK with field next', async () => {
    const res = await callRoute(change, handler, { body: { current: 'old-secret', next: 'old-secret' } })
    expect(res.status).toBe(422)
    expect(res.body.error).toMatchObject({ code: 'PASSWORD_WEAK', field: 'next' })
  })

  it('rejects a short password with BAD_REQUEST', async () => {
    const res = await callRoute(change, handler, { body: { current: 'old-secret', next: 'short' }, raw: true })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'next' })
  })

  it('needs a session', async () => {
    const res = await callRoute(change, handler, { body: { current: 'old-secret', next: 'new-secret' }, session: null })
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('AUTH_REQUIRED')
  })

  it('needs the X-Boomail header', async () => {
    const res = await callRoute(change, handler, { body: { current: 'old-secret', next: 'new-secret' }, headers: { 'x-boomail': '0' } })
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('CSRF')
  })

  it('never echoes a password in an error', async () => {
    const res = await callRoute(change, handler, { body: { current: 'wrong-guess-77', next: 'new-secret-88' } })
    expect(JSON.stringify(res.body)).not.toMatch(/wrong-guess-77|new-secret-88/)
  })

  it('updates the session password after a change', async () => {
    const stubs = setServerStubs({ user: 'joe@example.com' })
    setPasswordService(createPasswordService({ runner, login: (user, password) => stubs.checkLogin({ user, password }) }))
    const res = await callRoute(change, handler, { body: { current: 'test', next: 'new-secret' } })
    expect(res.status).toBe(204)
    expect(runner.passwords.get('joe@example.com')).toBe('new-secret')
    expect(await stubs.checkLogin({ user: 'joe@example.com', password: 'new-secret' })).toBe(true)
    expect(await stubs.checkLogin({ user: 'joe@example.com', password: 'test' })).toBe(false)
  })

  it('runs on the default fake service with core checkLogin', async () => {
    setPasswordService(null)
    const wrong = await callRoute(change, handler, { body: { current: 'not-test', next: 'fresh-secret' } })
    expect(wrong.body.error).toMatchObject({ code: 'PASSWORD_WRONG', field: 'current' })
    const res = await callRoute(change, handler, { body: { current: 'test', next: 'fresh-secret' } })
    expect(res.status).toBe(204)
    const again = await callRoute(change, handler, { body: { current: 'test', next: 'other-secret' } })
    expect(again.body.error.code).toBe('PASSWORD_WRONG')
    const ok = await callRoute(change, handler, { body: { current: 'fresh-secret', next: 'other-secret' } })
    expect(ok.status).toBe(204)
  })
})
