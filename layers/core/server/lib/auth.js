// Login and logout. Login checks the address and password with an IMAP
// LOGIN through the MailStore (the adapter stays open for the session),
// then sets the boomail_sid cookie.

import { getCookie, setCookie, deleteCookie, getRequestIP, getRequestHeader } from 'h3'
import { BoomailError, isBoomailError } from '#shared/errors.js'
import { SESSION_COOKIE } from '#shared/api/common.js'
import { normalizeLogin } from '#shared/prefs/index.js'
import { getConfig, adapterConfig } from './config.js'
import { getCore } from './core.js'
import { createAdapter, asMailError } from './adapters.js'
import { logAuthFailure } from './auth-log.js'
import { sessionSummary } from './summary.js'
import { fullLogin } from './login-name.js'

export function cookieOptions(config = getConfig()) {
  return { httpOnly: true, secure: !!config.cookieSecure, sameSite: 'strict', path: config.baseURL }
}

// The client address for the rate limit and the fail2ban log. Behind
// Apache (trustProxy), it is the LAST X-Forwarded-For entry: Apache appends
// the address it saw, and every earlier entry comes from the client and can
// be anything. Node listens only on 127.0.0.1, so only Apache reaches it.
export function clientIP(event, config = getConfig()) {
  if (config.trustProxy) {
    const xff = getRequestHeader(event, 'x-forwarded-for')
    const last = String(xff || '').split(',').map(s => s.trim()).filter(Boolean).pop()
    if (last) return last.slice(0, 64)
  }
  return getRequestIP(event) || 'unknown'
}

// At most this many logins wait for the mail server at once, per address
// and in total. More answer RATE_LIMITED.
export const MAX_PENDING_PER_USER = 3
export const MAX_PENDING_TOTAL = 50

export const LIMIT_MESSAGE = 'Too many open connections to the mail server for this account. Close other boomail tabs or wait a minute, then try again.'
export const SERVER_MESSAGE = 'The mail server did not answer. Try again in a minute.'

// Dovecot refuses a login over mail_max_userip_connections with
// "NO [LIMIT] Maximum number of connections from user+IP exceeded".
export function isConnectionLimit(err) {
  const d = err?.detail
  if (d && (d.code === 'LIMIT' || d.limit === true)) return true
  return /\[LIMIT\]|maximum number of connections/i.test(String(err?.message || '') + ' ' + String(d?.text || ''))
}

// Logs in with IMAP. Returns the open MailStore, or throws AUTH_FAILED or
// MAIL_SERVER (with a plain message; LIMIT_MESSAGE when Dovecot's
// connection limit refused it).
export async function verifyLogin({ backend, user, password, config }) {
  let store
  try {
    store = await createAdapter('mailStore', { backend, user, password, config })
    await store.status('INBOX')
  } catch (err) {
    if (isBoomailError(err) && err.code === 'NOT_FOUND' && store) return store
    await Promise.resolve(store?.close?.()).catch(() => {})
    if (isConnectionLimit(err)) {
      throw new BoomailError('MAIL_SERVER', LIMIT_MESSAGE, { detail: { limit: true }, cause: err })
    }
    if (isBoomailError(err) && (err.code === 'AUTH_FAILED' || err.code === 'AUTH_REQUIRED')) {
      throw new BoomailError('AUTH_FAILED', 'Wrong address or password.')
    }
    const e = asMailError(err)
    if (e.code === 'MAIL_SERVER') throw new BoomailError('MAIL_SERVER', SERVER_MESSAGE, { detail: e.detail, cause: err })
    throw e
  }
  return store
}

// true when user and password log in; the connection is closed at once.
export async function checkPassword({ user, password }) {
  const config = getConfig()
  let store
  try {
    store = await verifyLogin({ backend: config.backend, user: normalizeLogin(user), password, config: adapterConfig(config.mail) })
  } catch (err) {
    if (err.code === 'AUTH_FAILED') return false
    throw err
  }
  await Promise.resolve(store.close?.()).catch(() => {})
  return true
}

export async function login(event, { email, password }) {
  const config = getConfig()
  const { sessions, limiter, prefs } = getCore()
  // A bare user name gets the site's domain, so both forms share one
  // address for the rate limit, the log, prefs and the session.
  const user = fullLogin(email, { host: getRequestHeader(event, 'host'), loginDomain: config.loginDomain })
  const ip = clientIP(event, config)
  const keys = [`ip:${ip}`, `user:${user}`]

  // No await between the checks and begin(), so parallel tries all count.
  if (limiter.blocked(keys)) {
    logAuthFailure({ user, ip, file: config.authLog })
    throw new BoomailError('RATE_LIMITED', 'Too many tries. Wait a few minutes and try again.')
  }
  if (limiter.pending(`user:${user}`) >= MAX_PENDING_PER_USER || limiter.pendingTotal >= MAX_PENDING_TOTAL) {
    throw new BoomailError('RATE_LIMITED', 'Too many sign-ins at once. Wait a moment and try again.')
  }
  const attempt = limiter.begin(keys)

  let store
  try {
    store = await verifyLogin({ backend: config.backend, user, password, config: adapterConfig(config.mail) })
  } catch (err) {
    if (err.code === 'AUTH_FAILED') {
      attempt.fail()
      logAuthFailure({ user, ip, file: config.authLog })
    }
    throw err
  } finally {
    attempt.end()
  }
  limiter.reset(`user:${user}`)

  // A new id on every login, so an old cookie cannot be reused.
  const old = sessions.get(getCookie(event, SESSION_COOKIE))
  if (old) await sessions.end(old, 'logout')

  // A password other than the one the user's sessions hold: the password
  // changed, so those sessions (maybe stolen ones) end now.
  if (!sessions.pool.matches(user, password)) await sessions.endUser(user, { reason: 'password' })

  const rec = sessions.create(user, password, { adapters: { mailStore: store } })
  setCookie(event, SESSION_COOKIE, rec.id, cookieOptions(config))
  return sessionSummary(user, prefs.read(user))
}

export async function logout(event) {
  const { sessions } = getCore()
  const rec = sessions.get(getCookie(event, SESSION_COOKIE))
  if (rec) await sessions.end(rec, 'logout')
  deleteCookie(event, SESSION_COOKIE, cookieOptions())
}
