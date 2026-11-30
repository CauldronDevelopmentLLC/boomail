import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createApp, createRouter, toWebHandler, defineEventHandler } from 'h3'
import { callRoute, setServerStubs } from '#test/contract.js'
import { events } from '#shared/api/notify.js'
import handler from '../server/api/events.get.js'
import { notifyConfig, openStreams, closeStreams } from '../server/utils/notify-hub.js'
import { watchableStore, summaryRow, parseFrames, tick } from './helpers.js'

const session = { id: 'sess-1', user: 'test@example.com', createdAt: 1, lastSeen: 1 }

// Opens the stream like a browser and reads frames until stop() or the end.
async function open() {
  const holder = {}
  const app = createApp()
  app.use(defineEventHandler(event => { holder.event = event; event.context.session = { ...session } }))
  const router = createRouter()
  router.get('/events', handler)
  app.use('/api', router.handler)
  const ac = new AbortController()
  const res = await toWebHandler(app)(new Request('http://localhost/api/events', { signal: ac.signal }))
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  const s = { res, holder, text: '', ended: false, reader }
  s.done = (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) { s.ended = true; return }
      s.text += dec.decode(value, { stream: true })
    }
  })().catch(() => { s.ended = true })
  s.frames = () => parseFrames(s.text)
  s.events = () => s.frames().filter(f => f.event)
  s.stop = async () => { await reader.cancel().catch(() => {}); await tick(5) }
  s.until = async (pred, ms = 1000) => {
    const end = Date.now() + ms
    while (!pred(s)) {
      if (Date.now() > end) throw new Error(`Timed out. Stream so far:\n${s.text}`)
      await tick(2)
    }
  }
  return s
}

describe('GET /api/events', () => {
  let t
  const pingMs = notifyConfig.pingMs
  beforeEach(() => {
    t = watchableStore({ counts: { total: 4120, unseen: 3 }, rows: [summaryRow(88231, { subject: 'Hi' })] })
    setServerStubs({ mailStore: t.impl })
    notifyConfig.pingMs = 20
  })
  afterEach(() => { notifyConfig.pingMs = pingMs })

  it('needs a session', async () => {
    const res = await callRoute(events, handler, { session: null })
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('AUTH_REQUIRED')
  })

  it('streams event-stream frames: counts first, then changes', async () => {
    const s = await open()
    expect(s.res.status).toBe(200)
    expect(s.res.headers.get('content-type')).toMatch(/^text\/event-stream/)
    expect(s.res.headers.get('cache-control')).toMatch(/no-cache/)
    await s.until(x => x.events().length >= 1 && t.listeners.length === 1)
    expect(s.frames()[0]).toEqual({ retry: 5000 })
    expect(s.events()[0]).toEqual({ event: 'folder', data: { path: 'INBOX', total: 4120, unseen: 3 } })

    t.state.counts = { total: 4121, unseen: 4 }
    t.fire({ type: 'new', folder: 'INBOX', uids: [88231] })
    await s.until(x => x.events().length >= 3)
    expect(s.events().slice(1)).toEqual([
      { event: 'new', data: { folder: 'INBOX', uids: [88231], from: 'Ann Example <ann@example.com>', subject: 'Hi' } },
      { event: 'folder', data: { path: 'INBOX', total: 4121, unseen: 4 } }
    ])
    await s.stop()
  })

  it('pings and ends the watcher when the browser leaves', async () => {
    const real = globalThis.useSession
    const seen = []
    globalThis.useSession = (event, opts) => { seen.push(opts); return real(event, opts) }
    const s = await open()
    await s.until(x => x.frames().some(f => f.comment === 'ping') && t.listeners.length === 1)
    await s.stop()
    globalThis.useSession = real
    await tick(10)
    expect(t.stops).toEqual(['INBOX'])
    // The ping check must not keep the session alive.
    expect(seen).toContainEqual({ touch: false })
  })

  it('sends session expired and ends when the session expires', async () => {
    const s = await open()
    await s.until(x => x.events().length >= 1 && t.listeners.length === 1)
    s.holder.event.context.session = null
    await s.until(x => x.ended)
    expect(s.events().at(-1)).toEqual({ event: 'session', data: { state: 'expired' } })
    await tick(5)
    expect(t.stops).toEqual(['INBOX'])
  })

  it('ends every open stream at once on shutdown, so the server need not wait for them', async () => {
    const a = await open()
    const b = await open()
    await a.until(x => x.events().length >= 1)
    await b.until(x => x.events().length >= 1)
    expect(openStreams.size).toBe(2)
    expect(closeStreams()).toBe(2)
    await a.until(x => x.ended)
    await b.until(x => x.ended)
    expect(openStreams.size).toBe(0)
    await tick(5)
    // One session: the two streams shared one INBOX watcher, now stopped.
    expect(t.stops).toEqual(['INBOX'])
  })

  it('forgets a stream the browser left', async () => {
    const s = await open()
    await s.until(x => x.events().length >= 1)
    expect(openStreams.size).toBe(1)
    await s.stop()
    expect(openStreams.size).toBe(0)
  })

  it('still streams when INBOX status fails', async () => {
    t.impl.status = async () => { throw new Error('down') }
    setServerStubs({ mailStore: t.impl })
    const err = console.error
    console.error = () => {}
    try {
      const s = await open()
      await s.until(x => x.frames().some(f => f.comment === 'ping'))
      expect(s.events()).toEqual([])
      await s.stop()
    } finally {
      console.error = err
    }
  })
})
