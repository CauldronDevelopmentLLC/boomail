// The server helpers from shared/server-helpers.js. Nitro auto-imports every
// export of this file into server routes, so it exports only the helpers.
// The logic is in ../lib/.

import { getQuery, getRouterParams, getHeader, setResponseStatus, setResponseHeaders, getCookie } from 'h3'
import { makeDefineApiRoute, makeDefineStreamRoute } from '#shared/server-helpers.js'
import { BoomailError } from '#shared/errors.js'
import { SESSION_COOKIE } from '#shared/api/common.js'
import { getCore, mailSent, addSessionEndHook } from '../lib/core.js'
import { getConfig } from '../lib/config.js'
import { createAiStore } from '../lib/ai-store.js'
import { aiSecretKey } from '../lib/ai-secret.js'
import { getAiSite, aiEnabled } from '../lib/ai.js'
import { siteDefaults } from '#shared/ai-site.js'
import { checkPassword } from '../lib/auth.js'
import { readJsonBody, DEFAULT_MAX_BODY } from '../lib/body.js'
import { BODY_LIMITS } from '../lib/body-limits.js'

const authRequired = () => new BoomailError('AUTH_REQUIRED', 'Please sign in.')

// -> { id, user, createdAt, lastSeen }. Throws AUTH_REQUIRED. Each call
// counts as activity for the 8 h idle timeout, unless touch is false (the
// SSE stream checks with touch: false, so an open tab still times out).
export function useSession(event, { touch = true } = {}) {
  const { sessions } = getCore()
  const rec = sessions.get(getCookie(event, SESSION_COOKIE))
  if (!rec) throw authRequired()
  if (touch) sessions.touch(rec)
  return sessions.view(rec)
}

function record(event) {
  return getCore().sessions.get(useSession(event).id)
}

export const useMailStore = event => getCore().sessions.adapter(record(event), 'mailStore')

// Tells listeners (core.js onMailSent) that this session sent to addresses.
export function noteSent(event, addresses) {
  const s = useSession(event, { touch: false })
  mailSent({ sessionId: s.id, user: s.user, addresses: [...addresses] })
}
export const useSubmitter = event => getCore().sessions.adapter(record(event), 'submitter')
export const useSieve = event => getCore().sessions.adapter(record(event), 'sieve')

// One prefs section for the session's user: { get(), set(value) }.
export function usePrefs(event, section) {
  const { user } = useSession(event)
  const { prefs } = getCore()
  prefs.getSection(user, section) // throws on an unknown section
  return {
    get: () => prefs.getSection(user, section),
    set: value => prefs.setSection(user, section, value)
  }
}

// Temp uploads for the session: { add(file), get(id), remove(id), list() }.
export const useUploads = event => record(event).uploads

// A fresh login through the MailStore factory, closed at once. false on
// AUTH_FAILED; throws MAIL_SERVER when the server cannot answer.
export function checkLogin({ user, password }) {
  return checkPassword({ user, password })
}

// After a password change: later connections of this session use the new password.
// Every other session of the user ends: a stolen session does not survive
// a password change.
export function updateSessionPassword(event, password) {
  return getCore().sessions.setPassword(record(event), password)
}

const io = {
  getQuery,
  getRouterParams: event => getRouterParams(event, { decode: true }),
  getHeader,
  setResponseStatus,
  useSession,
  log: (message, err) => console.error(`boomail: ${message}`, err)
}

// defineApiRoute(endpoint, handler, { maxBody }). A JSON body over maxBody
// bytes (default 64 KB, or the endpoint's entry in BODY_LIMITS) answers 413
// before it is read. Multipart routes read their own body and cap it there.
export function defineApiRoute(endpoint, handler, { maxBody } = {}) {
  const max = maxBody ?? BODY_LIMITS[endpoint?.id] ?? DEFAULT_MAX_BODY
  return makeDefineApiRoute({ ...io, readBody: event => readJsonBody(event, max) })(endpoint, handler)
}

// defineStreamRoute(endpoint, handler, { maxBody }): the same checks, then
// 200 text/event-stream; handler({ ..., emit, signal }). See
// shared/server-helpers.js. The signal aborts with 'closed' when the
// browser closes the request; a ping comment goes out every 25 s.
export function defineStreamRoute(endpoint, handler, { maxBody } = {}) {
  const max = maxBody ?? BODY_LIMITS[endpoint?.id] ?? DEFAULT_MAX_BODY
  return makeDefineStreamRoute({ ...io, setResponseHeaders, readBody: event => readJsonBody(event, max) })(endpoint, handler)
}

// The session user's AI key, memory files and usage (shared/ai-store.js).
// Throws AUTH_REQUIRED without a session.
export function useAiStore(event) {
  const { user } = useSession(event)
  const config = getConfig()
  return createAiStore({ dataDir: config.dataDir, user, secretKey: () => aiSecretKey(config) })
}

// The AI site and whether AI is on for the session's user:
//   site     ai.json turns AI on for the site
//   enabled  also prefs ai.enabled and a saved key
//   value    the checked ai.json, or the defaults (shared/ai-site.js) with
//            enabled: false when off
// Throws AUTH_REQUIRED without a session.
export function useAiSite(event) {
  const { user } = useSession(event, { touch: false })
  const s = getAiSite()
  const site = s.enabled === true
  return { site, enabled: site && aiEnabled(user), value: site ? s : { ...siteDefaults(), enabled: false } }
}

// fn(reason) once when the session ends: 'signout', 'expired' or 'restart'.
// Returns off(). session is useSession(event) (anything with its id).
export function onSessionEnd(session, fn) {
  return addSessionEndHook(session, fn)
}
