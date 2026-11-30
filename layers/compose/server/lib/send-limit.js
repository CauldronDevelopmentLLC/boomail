// Per-user send limit (user decision): at most SEND_LIMIT recipients per
// sliding hour, counted in boomail, because Postfix sees every user as
// 127.0.0.1 on the submission port. Counted per login, not per session.
// The count lives in memory and starts over when the server restarts.

import { BoomailError } from '#shared/errors.js'

export const SEND_LIMIT = 200
export const WINDOW_MS = 60 * 60 * 1000

// limiter.reserve(user, n) checks the limit and holds n recipients. It
// returns release(), which gives them back when the send fails. Throws
// RATE_LIMITED (field "to") when n would take the user past the limit.
export function createSendLimiter({ limit = SEND_LIMIT, windowMs = WINDOW_MS, now = () => Date.now() } = {}) {
  const sends = new Map() // user -> [{ at, n }], oldest first

  function current(user, t) {
    const list = (sends.get(user) || []).filter(e => e.at > t - windowMs)
    if (list.length) sends.set(user, list)
    else sends.delete(user)
    return list
  }

  function used(user) {
    return current(user, now()).reduce((sum, e) => sum + e.n, 0)
  }

  function reserve(user, n) {
    const key = String(user).toLowerCase()
    const t = now()
    const list = current(key, t)
    const total = list.reduce((sum, e) => sum + e.n, 0)
    if (n > limit) {
      throw new BoomailError('RATE_LIMITED',
        `A message can go to at most ${limit} recipients. This one has ${n}.`, { field: 'to' })
    }
    if (total + n > limit) {
      // When enough old sends leave the window for this one to fit.
      let free = limit - total
      let wait = windowMs
      for (const e of list) {
        free += e.n
        if (free >= n) { wait = e.at + windowMs - t; break }
      }
      const minutes = Math.max(1, Math.ceil(wait / 60000))
      const left = Math.max(0, limit - total)
      throw new BoomailError('RATE_LIMITED',
        `You can send to at most ${limit} recipients per hour. You have ${left} left, and this message has ${n}. ` +
        `You can send it in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`, { field: 'to' })
    }
    const entry = { at: t, n }
    list.push(entry)
    sends.set(key, list)
    return function release() {
      const l = sends.get(key)
      const i = l ? l.indexOf(entry) : -1
      if (i >= 0) l.splice(i, 1)
    }
  }

  return { reserve, used: user => used(String(user).toLowerCase()), clear: () => sends.clear() }
}

// The server's one limiter.
export const sendLimiter = createSendLimiter()
