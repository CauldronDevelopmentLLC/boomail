import { describe, it, expect, vi } from 'vitest'
import { createPasswordService, createFakePasswordRunner, createPassdbRunner } from '../server/lib/password.js'
import { PassdbError } from '../server/lib/passdb.js'

const user = 'joe@example.com'

describe('password service', () => {
  it('checks the current password, then writes the new password', async () => {
    const runner = createFakePasswordRunner()
    const login = vi.fn(async (u, p) => p === 'old-secret')
    const svc = createPasswordService({ runner, login })
    const run = vi.spyOn(runner, 'run')
    await svc.change({ user, current: 'old-secret', next: 'new-secret' })
    expect(login).toHaveBeenCalledWith(user, 'old-secret')
    expect(run).toHaveBeenCalledWith({ user, current: 'old-secret', password: 'new-secret' })
    expect(runner.passwords.get(user)).toBe('new-secret')
  })

  it('refuses a wrong current password and does not write', async () => {
    const runner = createFakePasswordRunner()
    const run = vi.spyOn(runner, 'run')
    const svc = createPasswordService({ runner, login: async () => false })
    await expect(svc.change({ user, current: 'bad', next: 'new-secret' }))
      .rejects.toMatchObject({ code: 'PASSWORD_WRONG', field: 'current' })
    expect(run).not.toHaveBeenCalled()
  })

  it('checks the policy before the login', async () => {
    const login = vi.fn(async () => true)
    const svc = createPasswordService({ runner: createFakePasswordRunner(), login })
    await expect(svc.change({ user, current: 'old-secret', next: 'old-secret' }))
      .rejects.toMatchObject({ code: 'PASSWORD_WEAK', field: 'next' })
    await expect(svc.change({ user, current: 'old-secret', next: 'line\nbreak' }))
      .rejects.toMatchObject({ code: 'PASSWORD_WEAK', field: 'next' })
    expect(login).not.toHaveBeenCalled()
  })

  it('uses the changed password in the fake runner', async () => {
    const runner = createFakePasswordRunner()
    const svc = createPasswordService({ runner, login: async () => true })
    await svc.change({ user, current: 'anything', next: 'second-pass' })
    await expect(svc.change({ user, current: 'anything', next: 'third-pass' }))
      .rejects.toMatchObject({ code: 'PASSWORD_WRONG' })
    await svc.change({ user, current: 'second-pass', next: 'third-pass' })
    expect(runner.passwords.get(user)).toBe('third-pass')
  })

  it('limits wrong tries to 5 in 5 minutes per user', async () => {
    let t = 1000
    const svc = createPasswordService({ runner: createFakePasswordRunner(), login: async (u, p) => p === 'right-pass', now: () => t })
    for (let i = 0; i < 5; i++) {
      await expect(svc.change({ user, current: 'wrong', next: 'new-secret' })).rejects.toMatchObject({ code: 'PASSWORD_WRONG' })
    }
    await expect(svc.change({ user, current: 'right-pass', next: 'new-secret' })).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    await svc.change({ user: 'ann@example.com', current: 'right-pass', next: 'new-secret' })
    t += 5 * 60 * 1000
    await svc.change({ user, current: 'right-pass', next: 'new-secret' })
  })

  it('passes errors from the login through', async () => {
    const err = Object.assign(new Error('down'), { code: 'MAIL_SERVER' })
    const svc = createPasswordService({ runner: createFakePasswordRunner(), login: async () => { throw err } })
    await expect(svc.change({ user, current: 'x', next: 'new-secret' })).rejects.toBe(err)
  })
})

describe('parallel changes', () => {
  // A login check that waits until the test releases it.
  function gatedLogin(ok) {
    const waiting = []
    const login = vi.fn(() => new Promise(resolve => waiting.push(() => resolve(ok))))
    return { login, release: () => waiting.splice(0).forEach(f => f()) }
  }

  it('allows one change per user at a time', async () => {
    const { login, release } = gatedLogin(false)
    const svc = createPasswordService({ runner: createFakePasswordRunner(), login })
    const first = svc.change({ user, current: 'guess-0', next: 'new-secret' })
    const rest = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) => svc.change({ user, current: `guess-${i + 1}`, next: 'new-secret' })))
    expect(rest.every(r => r.status === 'rejected' && r.reason.code === 'RATE_LIMITED')).toBe(true)
    await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(1))
    release()
    await expect(first).rejects.toMatchObject({ code: 'PASSWORD_WRONG' })
    // Another user is not blocked.
    const other = svc.change({ user: 'ann@example.com', current: 'x', next: 'new-secret' })
    await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(2))
    release()
    await expect(other).rejects.toMatchObject({ code: 'PASSWORD_WRONG' })
  })

  it('never checks more than 5 guesses in 5 minutes, even in parallel bursts', async () => {
    const login = vi.fn(async () => false)
    const svc = createPasswordService({ runner: createFakePasswordRunner(), login })
    for (let round = 0; round < 10; round++) {
      await Promise.allSettled(Array.from({ length: 10 }, (_, i) => svc.change({ user, current: `g${round}-${i}`, next: 'new-secret' })))
    }
    expect(login).toHaveBeenCalledTimes(5)
    await expect(svc.change({ user, current: 'right', next: 'new-secret' })).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('counts a wrong current password from passdb', async () => {
    const runner = { async run() { throw Object.assign(new Error('wrong'), { code: 'PASSWORD_WRONG' }) } }
    const login = vi.fn(async () => true)
    const svc = createPasswordService({ runner, login })
    for (let i = 0; i < 5; i++) await expect(svc.change({ user, current: 'x', next: 'new-secret' })).rejects.toMatchObject({ code: 'PASSWORD_WRONG' })
    await expect(svc.change({ user, current: 'x', next: 'new-secret' })).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('does not count a passdb failure after a good check, and frees the user', async () => {
    let fail = true
    const runner = { async run() { if (fail) throw Object.assign(new Error('busy'), { code: 'MAIL_SERVER' }) } }
    const svc = createPasswordService({ runner, login: async () => true })
    for (let i = 0; i < 6; i++) await expect(svc.change({ user, current: 'x', next: 'new-secret' })).rejects.toMatchObject({ code: 'MAIL_SERVER' })
    fail = false
    await svc.change({ user, current: 'x', next: 'new-secret' })
  })
})

describe('passdb runner', () => {
  const fake = fn => createPassdbRunner({ passdb: { change: fn } })
  const failWith = code => async () => { throw new PassdbError(code, `passdb said ${code}`) }

  it('passes the address, current and new password', async () => {
    const seen = []
    await fake(async input => { seen.push(input) }).run({ user, current: 'old-secret', password: 'new-secret' })
    expect(seen).toEqual([{ address: user, current: 'old-secret', password: 'new-secret' }])
  })

  it.each([
    ['PASSWORD_WRONG', { code: 'PASSWORD_WRONG', field: 'current' }],
    ['PASSWORD_WEAK', { code: 'PASSWORD_WEAK', field: 'next', message: 'passdb said PASSWORD_WEAK' }],
    ['BUSY', { code: 'MAIL_SERVER', message: 'The password store is busy. Try again in a minute.' }],
    ['UNAVAILABLE', { code: 'MAIL_SERVER', message: 'Password changes are not set up on this server.' }],
    ['BAD_INPUT', { code: 'INTERNAL' }],
    ['ERROR', { code: 'INTERNAL' }]
  ])('maps %s', async (code, expected) => {
    await expect(fake(failWith(code)).run({ user, current: 'a', password: 'b' })).rejects.toMatchObject(expected)
  })

  it('maps an unexpected error to INTERNAL', async () => {
    await expect(fake(async () => { throw new Error('boom') }).run({ user, current: 'a', password: 'b' }))
      .rejects.toMatchObject({ code: 'INTERNAL' })
  })

  it('gives "not set up" when the passdb file is missing', async () => {
    await expect(createPassdbRunner({ file: '/nonexistent/boomail/passdb' }).run({ user, current: 'old-secret', password: 'new-secret' }))
      .rejects.toMatchObject({ code: 'MAIL_SERVER', message: 'Password changes are not set up on this server.' })
  })
})
