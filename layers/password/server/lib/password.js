// Password change on the server.
//
//   usePasswordService(event).change({ user, current, next })
//
// 1. Checks the new password rules (lib/policy.js): PASSWORD_WEAK, field "next".
// 2. Checks the current password with a fresh IMAP login through the
//    MailStore adapter: PASSWORD_WRONG, field "current". Five wrong tries in
//    five minutes per user give RATE_LIMITED.
// 3. Writes the new password through a runner:
//      real: edits the Dovecot passdb file itself (passdb.js, runtime config
//            passdbPath). It checks the current password against passdb
//            again, under a lock, and replaces the file atomically.
//      fake: an in-memory map (BOOMAIL_BACKEND=fake).
// 4. The route then calls updateSessionPassword(event, next) (core).
// Secrets never go in logs or in error details.
// checkLogin is core's server helper (shared/server-helpers.js).

import { createHash, timingSafeEqual } from 'node:crypto'
import { BoomailError } from '#shared/errors.js'
import { passwordProblem, PASSWORD_MIN, PASSWORD_MAX } from '../../lib/policy.js'
import messages from '../../lib/messages.js'
import { createPassdb, PassdbError, PASSDB } from './passdb.js'

const text = (key, params = {}) =>
  String(messages[key] ?? key).replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m))

export function weakMessage(problem) {
  return text(`weak.${problem}`, { min: PASSWORD_MIN, max: PASSWORD_MAX })
}

// Compares two secrets in constant time.
export function sameSecret(a, b) {
  const h = v => createHash('sha256').update(String(v), 'utf8').digest()
  return timingSafeEqual(h(a), h(b))
}

// ---------------------------------------------------------------------------
// Runners: { run({ user, password }) } and, for the fake, verify().

// The real runner: edits passdb directly. passdb is injectable for tests.
export function createPassdbRunner({ file = PASSDB, passdb = createPassdb({ file }) } = {}) {
  return {
    passdb,
    async run({ user, current, password }) {
      try {
        await passdb.change({ address: user, current, password })
      } catch (err) {
        throw passdbError(err)
      }
    }
  }
}

// The API error for a passdb failure. Secrets never go in the detail.
export function passdbError(err) {
  const code = err instanceof PassdbError ? err.code : 'ERROR'
  const detail = { code, reason: err?.message, cause: err?.cause?.code }
  if (code === 'PASSWORD_WRONG') return new BoomailError('PASSWORD_WRONG', text('wrong'), { field: 'current', detail })
  if (code === 'PASSWORD_WEAK') return new BoomailError('PASSWORD_WEAK', err.message || weakMessage('short'), { field: 'next', detail })
  if (code === 'BUSY') return new BoomailError('MAIL_SERVER', text('busy'), { detail })
  if (code === 'UNAVAILABLE') return new BoomailError('MAIL_SERVER', text('unavailable'), { detail })
  return new BoomailError('INTERNAL', text('failed'), { detail })
}

// The fake runner keeps changed passwords in memory. verify() returns null
// for a user who has not changed the password yet.
export function createFakePasswordRunner(initial = {}) {
  const passwords = new Map(Object.entries(initial))
  return {
    passwords,
    async run({ user, password }) { passwords.set(user, password) },
    async verify(user, password) {
      return passwords.has(user) ? sameSecret(passwords.get(user), password) : null
    }
  }
}

// ---------------------------------------------------------------------------

// runner: a runner above. login(user, password) -> boolean.
export function createPasswordService({ runner, login, now = Date.now, maxTries = 5, window = 5 * 60 * 1000 }) {
  const fails = new Map() // user -> [time, ...]

  const recent = user => (fails.get(user) || []).filter(t => now() - t < window)

  async function verify(user, password) {
    if (runner.verify) {
      const r = await runner.verify(user, password)
      if (r !== null && r !== undefined) return r
    }
    return Boolean(await login(user, password))
  }

  const inFlight = new Set() // users with a change running

  // A try counts before any await, so parallel requests cannot get past the
  // limit. Only one change per user runs at a time; a second one gets
  // RATE_LIMITED.
  return {
    async change({ user, current, next }) {
      if (inFlight.has(user) || recent(user).length >= maxTries) throw new BoomailError('RATE_LIMITED', text('limited'))
      const problem = passwordProblem({ user, current, next })
      if (problem) throw new BoomailError('PASSWORD_WEAK', weakMessage(problem), { field: 'next' })
      inFlight.add(user)
      const attempt = now()
      fails.set(user, [...recent(user), attempt])
      let verified = false
      try {
        if (!(await verify(user, current))) throw new BoomailError('PASSWORD_WRONG', text('wrong'), { field: 'current' })
        verified = true
        await runner.run({ user, current, password: next })
        fails.delete(user)
      } catch (err) {
        // The try stays counted when the current password was wrong (here or
        // in passdb). Any other failure after a good check does not count.
        if (verified && err?.code !== 'PASSWORD_WRONG') {
          const list = fails.get(user) || []
          const i = list.lastIndexOf(attempt)
          if (i >= 0) list.splice(i, 1)
        }
        throw err
      } finally {
        inFlight.delete(user)
      }
    }
  }
}

let service = null

// One service per server. The backend comes from runtime config
// (BOOMAIL_BACKEND), the passdb path from runtimeConfig.passdbPath.
export function usePasswordService(event) {
  if (!service) {
    const config = useRuntimeConfig(event)
    const backend = config.backend || process.env.BOOMAIL_BACKEND || 'fake'
    const runner = backend === 'real'
      ? createPassdbRunner({ file: config.passdbPath || PASSDB })
      : createFakePasswordRunner()
    service = createPasswordService({ runner, login: (user, password) => checkLogin({ user, password }) })
  }
  return service
}

// Tests: replace the service, or pass null to build a new one on next use.
export function setPasswordService(next) {
  service = next
}
