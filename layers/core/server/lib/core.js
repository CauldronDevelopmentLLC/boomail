// Core's server singletons: the session store, the login rate limiter and
// the prefs store, built from config.js on first use.
// Other layers may import onAnySessionEnd from here (notify closes its streams),
// and onSessionStart and onMailSent (filters collects the people a user
// writes to, for the safe senders).

import { getConfig, adapterConfig } from './config.js'
import { createSessionStore } from './sessions.js'
import { createRateLimiter } from './rate-limit.js'
import { createPrefsStore } from './prefs-store.js'

let core = null
let timer = null
const endListeners = new Set()
const startListeners = new Set()
const sentListeners = new Set()
// Session id -> Set of fn(reason), from addSessionEndHook (the
// onSessionEnd(session, fn) server helper).
const sessionHooks = new Map()

// The session store's reasons -> the helper's (SESSION_END_REASONS).
const HOOK_REASONS = { logout: 'signout', password: 'signout', expired: 'expired' }

function tell(listeners, info) {
  for (const fn of listeners) {
    try {
      fn(info)
    } catch (err) {
      console.error('boomail: listener failed', err)
    }
  }
}

export function getCore() {
  if (core) return core
  const sessions = createSessionStore({
    backend: () => getConfig().backend,
    mailConfig: () => adapterConfig(getConfig().mail),
    uploadDir: () => getConfig().uploadDir
  })
  sessions.onEnd(info => {
    runSessionHooks(info.id, HOOK_REASONS[info.reason] || 'signout')
    for (const fn of endListeners) fn(info)
  })
  sessions.onCreate(info => tell(startListeners, info))
  let prefsDir = null
  let prefs = null
  core = {
    sessions,
    limiter: createRateLimiter(),
    get prefs() {
      const dir = getConfig().dataDir
      if (!prefs || dir !== prefsDir) {
        prefsDir = dir
        prefs = createPrefsStore({ dir })
      }
      return prefs
    }
  }
  if (!timer) {
    timer = setInterval(() => {
      core?.sessions.sweep().catch(err => console.error('boomail: session sweep failed', err))
      core?.limiter.prune()
    }, 60 * 1000)
    timer.unref?.()
  }
  return core
}

// fn({ id, user, reason }) when a session ends ('logout', 'expired', or
// 'password' when a password change ends the user's other sessions).
export function onAnySessionEnd(fn) {
  endListeners.add(fn)
  return () => endListeners.delete(fn)
}

// fn(reason) once when the session ends: 'signout' (sign out, a new login
// in the same browser, or a password change ending other sessions),
// 'expired' (idle or too old) or 'restart' (server shutdown). Returns
// off(). A session that already ended calls fn('expired') soon after.
export function addSessionEndHook(session, fn) {
  const id = session?.id
  if (typeof id !== 'string' || !id || typeof fn !== 'function') throw new Error('onSessionEnd needs a session and a function.')
  if (!sessionHooks.has(id)) sessionHooks.set(id, new Set())
  const hooks = sessionHooks.get(id)
  let done = false
  const once = reason => {
    if (done) return
    done = true
    hooks.delete(once)
    try {
      fn(reason)
    } catch (err) {
      console.error('boomail: session end hook failed', err)
    }
  }
  hooks.add(once)
  if (!getCore().sessions.has(id)) queueMicrotask(() => { if (hooks.has(once)) { dropHook(id, once); once('expired') } })
  return () => dropHook(id, once)
}

function dropHook(id, fn) {
  const hooks = sessionHooks.get(id)
  if (!hooks) return
  hooks.delete(fn)
  if (!hooks.size) sessionHooks.delete(id)
}

function runSessionHooks(id, reason) {
  const hooks = sessionHooks.get(id)
  if (!hooks) return 0
  sessionHooks.delete(id)
  const all = [...hooks]
  for (const fn of all) fn(reason)
  return all.length
}

// Server shutdown: every hook runs with 'restart'. Sessions do not survive
// a restart anyway. Returns how many ran.
export function endAllSessionHooks(reason = 'restart') {
  let n = 0
  for (const id of [...sessionHooks.keys()]) n += runSessionHooks(id, reason)
  return n
}

// fn({ id, user }) after a login creates a session.
export function onSessionStart(fn) {
  startListeners.add(fn)
  return () => startListeners.delete(fn)
}

// fn({ sessionId, user, addresses }) after a message went out. addresses:
// every To, Cc and Bcc recipient.
export function onMailSent(fn) {
  sentListeners.add(fn)
  return () => sentListeners.delete(fn)
}

export function mailSent(info) {
  tell(sentListeners, info)
}

// Tests: drop every session and start fresh.
export async function resetCore() {
  if (core) await core.sessions.endAll()
  core = null
}
