// One INBOX watcher per session, shared by every open tab of that session.
// The watcher turns MailStore.watch() changes into SSE frames
// (shared/events.js) and sends them to each subscribed stream.
//
// Nitro auto-imports every export here, so each name starts with "notify".

import { formatEvent, PING_SECONDS } from '#shared/events.js'

export const NOTIFY_FOLDER = 'INBOX'

// Tests shorten the ping.
export const notifyConfig = { pingMs: PING_SECONDS * 1000 }

// "Ann Example <ann@example.com>", or the address alone.
export function notifyFromText(list) {
  const a = Array.isArray(list) ? list[0] : null
  if (!a) return ''
  const name = (a.name || '').trim()
  const addr = (a.address || '').trim()
  const text = name && addr && name !== addr ? `${name} <${addr}>` : name || addr
  return text.slice(0, 1000)
}

export async function notifyFolderFrame(store, folder) {
  const st = await store.status(folder)
  return formatEvent('folder', { path: folder, total: st.total, unseen: st.unseen })
}

// The newest of uids, with its sender and subject.
async function newFrame(store, folder, uids) {
  const newest = Math.max(...uids)
  let row = null
  try {
    const r = await store.listMessages(folder, { sort: 'arrival', dir: 'desc', page: 1, size: Math.min(50, Math.max(1, uids.length)), thread: false })
    row = r.messages.find(m => m.uid === newest) || null
  } catch {
    // The message may be gone already. Send the event without details.
  }
  return formatEvent('new', {
    folder,
    uids: [...uids].sort((a, b) => a - b),
    from: row ? notifyFromText(row.from) : '',
    subject: row ? row.subject.slice(0, 10000) : ''
  })
}

export function createNotifyHub({ log = (msg, err) => console.error(`notify: ${msg}`, err) } = {}) {
  const watchers = new Map()

  function broadcast(w, frame) {
    for (const send of w.subs) {
      try { send(frame) } catch (err) { log('send failed', err) }
    }
  }

  async function handle(w, change) {
    const { type, folder = w.folder } = change
    const uids = Array.isArray(change.uids) ? change.uids.filter(u => Number.isInteger(u) && u > 0) : []
    const frames = []
    if (type === 'new' && uids.length) frames.push(await newFrame(w.store, folder, uids))
    if (type === 'expunged' && uids.length) frames.push(formatEvent('expunged', { folder, uids }))
    // Every change, flags included, can move the counts.
    frames.push(await notifyFolderFrame(w.store, folder))
    for (const f of frames) broadcast(w, f)
  }

  function stopWatcher(w) {
    w.closed = true
    if (watchers.get(w.key) === w) watchers.delete(w.key)
    w.ready.then(() => w.stop?.()).catch(err => log('stop failed', err))
  }

  // key: the session id. store: the session's MailStore. send(frame): writes
  // one SSE frame. Resolves to unsubscribe() once the watcher runs.
  async function subscribe(key, store, send, folder = NOTIFY_FOLDER) {
    let w = watchers.get(key)
    if (!w) {
      w = { key, store, folder, subs: new Set(), stop: null, closed: false, queue: Promise.resolve() }
      watchers.set(key, w)
      const watcher = w
      w.ready = store.watch(folder, change => {
        // Keep the order of changes; one failure does not stop the next.
        watcher.queue = watcher.queue.then(() => watcher.closed ? null : handle(watcher, change))
          .catch(err => log('change failed', err))
      }).then(h => {
        watcher.stop = h.stop
        if (watcher.closed) watcher.stop()
      }, err => {
        log('watch failed', err)
        // Let the next stream try again.
        if (watchers.get(key) === watcher) watchers.delete(key)
      })
    }
    w.subs.add(send)
    await w.ready
    const watcher = w
    let done = false
    return () => {
      if (done) return
      done = true
      watcher.subs.delete(send)
      if (!watcher.subs.size && !watcher.closed) stopWatcher(watcher)
    }
  }

  return {
    subscribe,
    // Number of live watchers, for tests and logs.
    get size() { return watchers.size },
    subscribers(key) { return watchers.get(key)?.subs.size || 0 }
  }
}

export const notifyHub = createNotifyHub()

// The open event streams, each as its close(). A stream never ends by
// itself, and on SIGTERM Nitro waits up to 30 s for open connections, so
// systemd killed boomail after its 20 s stop timeout whenever a tab was
// open. plugins/shutdown.js closes them all at once instead; the tabs then
// reconnect to the new process.
export const openStreams = new Set()

export function closeStreams() {
  const n = openStreams.size
  for (const close of [...openStreams]) close()
  return n
}
