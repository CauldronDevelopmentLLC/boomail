// Mail connections shared by every session of one user.
//
// Every boomail session reaches Dovecot from 127.0.0.1, and Dovecot allows
// 10 connections per user and IP (mail_max_userip_connections). So core does
// not open a MailStore per session: each user gets one MailStore and one
// SieveStore, shared by all of that user's sessions (tabs, repeated logins)
// and closed when the last session ends. IDLE watches are shared too: one
// watch per user and folder, fanned out to every listener (each notify
// stream), stopped when the last listener leaves.
//
// The pool keeps the newest verified password. Login always checks the
// password with a fresh LOGIN first (auth.js), so a new password never rides
// on an old connection. When the password changes, the next call opens new
// adapters with it, moves the watches over and closes the old adapters.

import { createHash, timingSafeEqual } from 'node:crypto'
import { BoomailError } from '#shared/errors.js'
import { seal, open } from './crypto.js'
import { createAdapter, KINDS } from './adapters.js'

// Adapter kinds shared per user. The Submitter talks to Postfix and stays per session.
export const SHARED_KINDS = Object.freeze(['mailStore', 'sieve'])

const digest = text => createHash('sha256').update(String(text)).digest()

export function createUserPool({ backend = () => 'fake', mailConfig = () => ({}), log = console.error } = {}) {
  const users = new Map()

  function samePassword(e, password) {
    return timingSafeEqual(digest(open(e.secret)), digest(password))
  }

  function retire(kind, promise) {
    Promise.resolve(promise)
      .then(a => a?.close?.())
      .catch(err => log(`boomail: closing a shared ${kind} failed`, err))
  }

  // The adapter for e at the current password version.
  function get(e, kind) {
    if (e.closed) return Promise.reject(new BoomailError('AUTH_REQUIRED', 'Please sign in.'))
    const slot = e.adapters[kind]
    if (slot && slot.version === e.version) return slot.promise
    const promise = Promise.resolve().then(() => createAdapter(kind, {
      backend: backend(), user: e.user, password: open(e.secret), config: mailConfig()
    }))
    const next = { promise, version: e.version }
    e.adapters[kind] = next
    promise.catch(() => { if (e.adapters[kind] === next) delete e.adapters[kind] })
    if (slot) {
      // The password changed: move the watches, then close the old adapter.
      if (kind === 'mailStore') promise.then(() => rearm(e), () => {})
      retire(kind, slot.promise)
    }
    return promise
  }

  function install(e, kind, adapter) {
    const slot = e.adapters[kind]
    e.adapters[kind] = { promise: Promise.resolve(adapter), version: e.version }
    if (slot) {
      if (kind === 'mailStore') rearm(e)
      retire(kind, slot.promise)
    }
  }

  // --- shared watches --------------------------------------------------

  function arm(e, w) {
    const p = get(e, 'mailStore').then(store => store.watch(w.folder, change => {
      for (const fn of [...w.listeners]) {
        try { fn(change) } catch (err) { log('boomail: watch listener failed', err) }
      }
    }))
    w.handle = p
    p.catch(() => { if (w.handle === p) w.handle = null })
    return p
  }

  function stopHandle(h) {
    Promise.resolve(h).then(x => x?.stop?.()).catch(() => {})
  }

  function rearm(e) {
    for (const w of e.watches.values()) {
      const old = w.handle
      arm(e, w).catch(err => log('boomail: re-watching failed', err))
      if (old) stopHandle(old)
    }
  }

  async function watch(e, folder, listener) {
    let w = e.watches.get(folder)
    if (!w) {
      w = { folder, listeners: new Set(), handle: null }
      e.watches.set(folder, w)
    }
    w.listeners.add(listener)
    try {
      await (w.handle || arm(e, w))
    } catch (err) {
      w.listeners.delete(listener)
      if (!w.listeners.size && e.watches.get(folder) === w) e.watches.delete(folder)
      throw err
    }
    let stopped = false
    return {
      stop: async () => {
        if (stopped) return
        stopped = true
        w.listeners.delete(listener)
        if (w.listeners.size) return
        if (e.watches.get(folder) === w) e.watches.delete(folder)
        const h = w.handle
        w.handle = null
        if (h) await Promise.resolve(h).then(x => x?.stop?.()).catch(() => {})
      }
    }
  }

  // --- public ------------------------------------------------------------

  // A session of user joins, after its password was checked. mailStore: the
  // logged-in MailStore from that check; the pool keeps it when it has none
  // open (or the password changed), else closes it.
  function join(user, sessionId, password, { mailStore } = {}) {
    let e = users.get(user)
    if (!e) {
      e = { user, secret: seal(password), version: 1, refs: new Set(), adapters: {}, watches: new Map(), wrappers: {}, closed: false }
      users.set(user, e)
    } else if (!samePassword(e, password)) {
      e.secret = seal(password)
      e.version++
    }
    e.refs.add(sessionId)
    if (mailStore) {
      const slot = e.adapters.mailStore
      if (!slot || slot.version !== e.version) install(e, 'mailStore', mailStore)
      else retire('mailStore', mailStore)
    }
    return e
  }

  // A session ends. The last one closes the user's adapters and watches.
  async function leave(user, sessionId) {
    const e = users.get(user)
    if (!e || !e.refs.delete(sessionId) || e.refs.size) return
    users.delete(user)
    e.closed = true
    const handles = [...e.watches.values()].map(w => w.handle).filter(Boolean)
    e.watches.clear()
    await Promise.all(handles.map(h => Promise.resolve(h).then(x => x?.stop?.()).catch(() => {})))
    const slots = Object.entries(e.adapters)
    e.adapters = {}
    await Promise.all(slots.map(async ([kind, slot]) => {
      try {
        const a = await slot.promise
        await a?.close?.()
      } catch (err) {
        log(`boomail: closing a shared ${kind} failed`, err)
      }
    }))
  }

  // After a password change. Later connections use the new password.
  function setPassword(user, password) {
    const e = users.get(user)
    if (!e || samePassword(e, password)) return
    e.secret = seal(password)
    e.version++
  }

  // The user's shared adapter of kind, with every method of its contract.
  // close() does nothing: the pool closes it after the last session.
  function adapter(user, kind) {
    const e = users.get(user)
    if (!e) throw new BoomailError('AUTH_REQUIRED', 'Please sign in.')
    if (e.wrappers[kind]) return e.wrappers[kind]
    const out = {}
    for (const name of Object.keys(KINDS[kind].def.methods)) {
      if (name === 'close') out.close = async () => {}
      else if (kind === 'mailStore' && name === 'watch') out.watch = (folder, listener) => watch(e, folder, listener)
      else out[name] = async (...args) => (await get(e, kind))[name](...args)
    }
    e.wrappers[kind] = Object.freeze(out)
    return e.wrappers[kind]
  }

  return {
    // True when the user has no open share, or it holds this password.
    matches(user, password) {
      const e = users.get(user)
      return !e || samePassword(e, password)
    },
    join,
    leave,
    setPassword,
    adapter,
    // For tests and logs.
    stats(user) {
      const e = users.get(user)
      if (!e) return null
      return {
        sessions: e.refs.size,
        adapters: Object.keys(e.adapters),
        watches: Object.fromEntries([...e.watches].map(([f, w]) => [f, w.listeners.size]))
      }
    },
    get size() { return users.size }
  }
}
