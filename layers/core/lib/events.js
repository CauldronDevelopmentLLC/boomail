// The Server-Sent Events client behind this.$events (contract:
// shared/plugins.js and shared/events.js). One EventSource for the app.
// Each event is checked against its schema; a bad one is dropped.
// session {"state":"expired"} calls onExpired(). When the stream closes
// (for example a 404 because the notify layer is not installed), it tries
// again later, waiting longer each time. Before that it asks checkSession():
// a stream refused with 401 (the server restarted and forgot the session)
// looks like any other closed stream, so false there calls onExpired() and
// stops. A check that fails (server unreachable) retries as usual.

import { EVENTS, checkEvent } from '#shared/events.js'

export function createEventClient({
  url,
  EventSource: ES,
  reactive = x => x,
  onExpired = () => {},
  // async () => false when the session is gone, true when it is live.
  checkSession = async () => true,
  retryMs = 5000,
  maxRetryMs = 5 * 60 * 1000,
  timers = { setTimeout: (...a) => globalThis.setTimeout(...a), clearTimeout: (...a) => globalThis.clearTimeout(...a) },
  log = (...a) => console.warn(...a)
} = {}) {
  const listeners = {}
  let source = null
  let timer = null
  let wait = retryMs
  let running = false

  const state = reactive({
    connected: false,
    on(name, fn) {
      if (!Object.hasOwn(EVENTS, name)) throw new Error(`Unknown event ${name}`)
      ;(listeners[name] ||= new Set()).add(fn)
      return () => listeners[name]?.delete(fn)
    }
  })

  function dispatch(name, raw) {
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      log(`boomail: ${name} event is not JSON`)
      return
    }
    const r = checkEvent(name, data)
    if (!r.ok) {
      log(`boomail: bad ${name} event`, r.errors)
      return
    }
    for (const fn of [...(listeners[name] || [])]) {
      try { fn(r.value) } catch (err) { log(`boomail: ${name} listener failed`, err) }
    }
    if (name === 'session' && r.value.state === 'expired') onExpired()
  }

  function connect() {
    const Ctor = ES || globalThis.EventSource
    if (!running || !Ctor) return
    source = new Ctor(typeof url === 'function' ? url() : url, { withCredentials: true })
    source.onopen = () => {
      state.connected = true
      wait = retryMs
    }
    source.onerror = () => {
      state.connected = false
      // CLOSED (2): the browser gave up; try again later ourselves.
      if (source && source.readyState === 2) {
        source.close()
        source = null
        retry()
      }
    }
    for (const name of Object.keys(EVENTS)) source.addEventListener(name, ev => dispatch(name, ev.data))
  }

  async function retry() {
    let live = true
    try {
      live = await checkSession()
    } catch {
      // Cannot tell (server down): keep trying.
    }
    if (!running) return
    if (live === false) {
      stop()
      onExpired()
      return
    }
    timer = timers.setTimeout(() => { timer = null; connect() }, wait)
    wait = Math.min(wait * 2, maxRetryMs)
  }

  function start() {
    if (running) return
    running = true
    wait = retryMs
    connect()
  }

  function stop() {
    running = false
    if (timer) timers.clearTimeout(timer)
    timer = null
    source?.close()
    source = null
    state.connected = false
  }

  return { state, start, stop, dispatch, get running() { return running } }
}
