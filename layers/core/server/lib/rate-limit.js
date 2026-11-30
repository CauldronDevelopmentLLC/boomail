// Login rate limit: at most `max` failed tries per `windowMs`, per key.
// Core uses two keys per try: "ip:<address>" and "user:<login>".
// A try still waiting for the mail server counts toward the limit too, so
// parallel guesses cannot all slip in before the first failure is recorded:
//
//   if (limiter.blocked(keys)) refuse
//   const attempt = limiter.begin(keys)     // no await between these two
//   try { ... } catch { attempt.fail() } finally { attempt.end() }

export function createRateLimiter({ max = 5, windowMs = 5 * 60 * 1000, now = () => Date.now() } = {}) {
  const hits = new Map()
  const pending = new Map()
  let pendingTotal = 0

  const recent = key => {
    const t = now()
    const list = (hits.get(key) || []).filter(x => t - x < windowMs)
    if (list.length) hits.set(key, list)
    else hits.delete(key)
    return list
  }

  const add = (key, n) => {
    const v = (pending.get(key) || 0) + n
    if (v > 0) pending.set(key, v)
    else pending.delete(key)
  }

  function fail(keys) {
    const t = now()
    for (const k of keys) hits.set(k, [...recent(k), t])
  }

  return {
    // True when any key is at the limit, counting tries still in flight.
    blocked: keys => keys.some(k => recent(k).length + (pending.get(k) || 0) >= max),
    fail,
    // Starts a try. Returns { fail(), end() }; call end() exactly once.
    begin(keys) {
      for (const k of keys) add(k, 1)
      pendingTotal++
      let failed = false
      let ended = false
      return {
        fail() { failed = true },
        end() {
          if (ended) return
          ended = true
          for (const k of keys) add(k, -1)
          pendingTotal--
          if (failed) fail(keys)
        }
      }
    },
    // Tries in flight for one key, or for all keys.
    pending: key => pending.get(key) || 0,
    get pendingTotal() { return pendingTotal },
    reset(key) { hits.delete(key) },
    // Seconds until the key may try again; 0 when it may try now.
    retryAfter(keys) {
      const t = now()
      let wait = 0
      for (const k of keys) {
        const list = recent(k)
        if (list.length >= max) wait = Math.max(wait, list[list.length - max] + windowMs - t)
      }
      return Math.ceil(wait / 1000)
    },
    prune() { for (const k of [...hits.keys()]) recent(k) },
    get size() { return hits.size }
  }
}
