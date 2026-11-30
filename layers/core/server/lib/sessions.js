// In-memory sessions. A session holds the lowercase login, the password
// (sealed with AES-GCM, see crypto.js), its Submitter and the temp uploads.
// The MailStore and SieveStore are shared by all sessions of a user
// (user-pool.js), so many tabs and logins stay under Dovecot's connection
// limit. It ends after 8 h without a request, on logout, or when the
// process stops. Sessions do not survive a restart: the user signs in again.

import { seal, open, randomId } from './crypto.js'
import { createAdapter, KINDS, lazyAdapter } from './adapters.js'
import { createUploads } from './uploads.js'
import { createUserPool, SHARED_KINDS } from './user-pool.js'

export const IDLE_SECONDS = 8 * 3600
// A session ends 7 days after login, however active it is.
export const MAX_AGE_SECONDS = 7 * 24 * 3600
export const UPLOAD_MAX_AGE_MS = 24 * 3600 * 1000

export function createSessionStore({
  now = () => Date.now(),
  idleMs = IDLE_SECONDS * 1000,
  maxAgeMs = MAX_AGE_SECONDS * 1000,
  backend = () => 'fake',
  mailConfig = () => ({}),
  uploadDir = () => null,
  log = console.error
} = {}) {
  const sessions = new Map()
  const endListeners = new Set()
  const createListeners = new Set()
  const pool = createUserPool({ backend, mailConfig, log })

  function create(user, password, { adapters = {} } = {}) {
    const t = now()
    const rec = {
      id: randomId(),
      user,
      createdAt: t,
      lastSeen: t,
      secret: seal(password),
      opened: {}, // kind -> Promise<adapter>
      wrappers: {}, // kind -> lazy adapter
      uploads: null,
      ended: false
    }
    for (const [kind, a] of Object.entries(adapters)) {
      if (!SHARED_KINDS.includes(kind)) rec.opened[kind] = Promise.resolve(a)
    }
    pool.join(user, rec.id, password, { mailStore: adapters.mailStore })
    rec.uploads = createUploads({ dir: uploadDir() ? `${uploadDir()}/${rec.id}` : null, now })
    sessions.set(rec.id, rec)
    for (const fn of createListeners) {
      try { fn({ id: rec.id, user }) } catch (err) { log('boomail: session start listener failed', err) }
    }
    return rec
  }

  const expired = rec => now() - rec.lastSeen >= idleMs || now() - rec.createdAt >= maxAgeMs

  // The live session for id, or null. An idle session ends here.
  function get(id) {
    if (typeof id !== 'string' || !id) return null
    const rec = sessions.get(id)
    if (!rec) return null
    if (expired(rec)) {
      end(rec, 'expired')
      return null
    }
    return rec
  }

  function touch(rec) {
    rec.lastSeen = now()
    return rec
  }

  function adapter(rec, kind) {
    if (SHARED_KINDS.includes(kind)) return pool.adapter(rec.user, kind)
    if (!rec.wrappers[kind]) {
      rec.wrappers[kind] = lazyAdapter(KINDS[kind].def, () => openAdapter(rec, kind))
    }
    return rec.wrappers[kind]
  }

  function openAdapter(rec, kind) {
    if (rec.ended) return Promise.reject(new Error('The session has ended.'))
    if (!rec.opened[kind]) {
      const p = Promise.resolve().then(() => createAdapter(kind, {
        backend: backend(), user: rec.user, password: open(rec.secret), config: mailConfig()
      }))
      rec.opened[kind] = p
      p.catch(() => { if (rec.opened[kind] === p) delete rec.opened[kind] })
    }
    return rec.opened[kind]
  }

  // Ends every session of user except the one with id except.
  async function endUser(user, { except = null, reason = 'password' } = {}) {
    const jobs = []
    for (const rec of [...sessions.values()]) {
      if (rec.user === user && rec.id !== except) jobs.push(end(rec, reason))
    }
    await Promise.all(jobs)
    return jobs.length
  }

  // reason: 'logout' | 'expired' | 'password'
  async function end(rec, reason = 'logout') {
    if (rec.ended) return
    rec.ended = true
    sessions.delete(rec.id)
    for (const fn of endListeners) {
      try { fn({ id: rec.id, user: rec.user, reason }) } catch (err) { log('boomail: session end listener failed', err) }
    }
    const opened = Object.values(rec.opened)
    rec.opened = {}
    const shared = pool.leave(rec.user, rec.id).catch(err => log('boomail: releasing shared adapters failed', err))
    await Promise.all([shared, ...opened.map(async p => {
      try {
        const a = await p
        await a?.close?.()
      } catch (err) {
        log('boomail: closing an adapter failed', err)
      }
    })])
    rec.uploads.clear()
  }

  // Ends idle sessions and removes uploads older than 24 h.
  async function sweep() {
    const jobs = []
    for (const rec of [...sessions.values()]) {
      if (expired(rec)) jobs.push(end(rec, 'expired'))
      else rec.uploads.removeOlderThan(UPLOAD_MAX_AGE_MS)
    }
    await Promise.all(jobs)
  }

  return {
    create, get, touch, end, endUser, sweep, adapter, openAdapter,
    password: rec => open(rec.secret),
    // After a password change in this session: every other session of the
    // user ends (a stolen cookie stops working), then this one and the
    // shared connections use the new password.
    async setPassword(rec, password) {
      await endUser(rec.user, { except: rec.id, reason: 'password' })
      rec.secret = seal(password)
      pool.setPassword(rec.user, password)
    },
    pool,
    // fn({ id, user }) after a login creates a session. Returns off().
    onCreate(fn) {
      createListeners.add(fn)
      return () => createListeners.delete(fn)
    },
    // fn({ id, user, reason }) when a session ends. Returns off().
    onEnd(fn) {
      endListeners.add(fn)
      return () => endListeners.delete(fn)
    },
    view: rec => ({ id: rec.id, user: rec.user, createdAt: rec.createdAt, lastSeen: rec.lastSeen }),
    // Whether id is a session that has not ended yet (an idle one counts
    // until the next request or sweep ends it).
    has: id => sessions.has(id),
    get size() { return sessions.size },
    async endAll() { await Promise.all([...sessions.values()].map(r => end(r, 'logout'))) }
  }
}
