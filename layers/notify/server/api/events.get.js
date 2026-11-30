// GET /api/events: the Server-Sent Events stream (shared/events.js).
// Sends the INBOX counts at once, then folder, new and expunged events from
// the session's INBOX watcher, and a ": ping" comment every 25 s. Each ping
// also checks the session. When it has expired, the stream sends
// session {"state":"expired"} and ends.

import { events } from '#shared/api/notify.js'
import { formatEvent, PING_FRAME } from '#shared/events.js'
import { notifyHub, notifyConfig, notifyFolderFrame, NOTIFY_FOLDER, openStreams } from '../utils/notify-hub.js'

export default defineApiRoute(events, async ({ event, session }) => {
  const store = useMailStore(event)
  setResponseHeaders(event, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no'
  })

  const enc = new TextEncoder()
  let close = () => {}

  const stream = new ReadableStream({
    async start(controller) {
      let open = true
      let unsubscribe = null
      let timer = null

      const send = frame => {
        if (!open) return
        try { controller.enqueue(enc.encode(frame)) } catch { close() }
      }
      close = () => {
        if (!open) return
        open = false
        openStreams.delete(close)
        clearInterval(timer)
        unsubscribe?.()
        try { controller.close() } catch { /* already closed */ }
      }

      openStreams.add(close)
      send('retry: 5000\n\n')
      // touch: false so an open tab does not keep the session alive.
      // useSession may be sync or async; handle both.
      timer = setInterval(() => {
        Promise.resolve().then(() => useSession(event, { touch: false })).then(() => send(PING_FRAME), err => {
          if (err?.code !== 'AUTH_REQUIRED') return send(PING_FRAME)
          send(formatEvent('session', { state: 'expired' }))
          close()
        })
      }, notifyConfig.pingMs)

      try {
        send(await notifyFolderFrame(store, NOTIFY_FOLDER))
      } catch (err) {
        console.error('notify: INBOX status failed', err)
      }
      const off = await notifyHub.subscribe(session.id, store, send, NOTIFY_FOLDER)
      if (open) unsubscribe = off
      else off()
    },
    cancel() { close() }
  })

  event.node?.req?.on?.('close', () => close())
  return stream
})
