// Notify client state: live folder counts from the SSE stream, the unseen
// count in the tab title, and browser notifications for new mail.
// The plugin in plugins/notify.js calls installNotify() once.

import { reactive, watch } from 'vue'
import { href } from '#shared/routes.js'

export const TITLE_FOLDER = 'INBOX'

export const notifyStore = reactive({
  // path -> { total, unseen }, from folder events.
  folders: {},
  // Notification.permission: 'default' | 'granted' | 'denied', or 'unsupported'.
  permission: 'unsupported'
})

export function inboxUnseen() {
  return notifyStore.folders[TITLE_FOLDER]?.unseen || 0
}

// The title with the count: notify.titleCount, "({n}) {title}" in English.
export const TITLE_COUNT = '({n}) {title}'

const usable = format => typeof format === 'string' && format.includes('{n}') && format.includes('{title}')
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function countPattern(format) {
  const parts = format.split(/(\{n\}|\{title\})/)
  const src = parts.map(p => (p === '{n}' ? '\\d+' : p === '{title}' ? '([\\s\\S]*)' : escape(p))).join('')
  return new RegExp(`^${src}$`)
}

// Formats a title has had (in any UI language), so a count added in one
// language comes off after a switch to another.
const seenFormats = new Set([TITLE_COUNT])

// "(3) boomail" for 3 unseen; the plain title for 0. Safe to call again.
// format: the count text with {n} and {title}.
export function titleWithCount(title, n, format = TITLE_COUNT) {
  if (!usable(format)) format = TITLE_COUNT
  seenFormats.add(format)
  let base = String(title || '')
  for (const f of [format, ...seenFormats]) {
    const m = countPattern(f).exec(base)
    if (m) { base = m[1]; break }
  }
  return n > 0 ? format.replace(/\{(n|title)\}/g, (_, k) => (k === 'n' ? String(n) : base)) : base
}

export function applyFolder({ path, total, unseen }) {
  notifyStore.folders[path] = { total, unseen }
}

export function resetNotify() {
  notifyStore.folders = {}
}

function readPermission(win) {
  const N = win?.Notification
  return N && typeof N.requestPermission === 'function' ? N.permission : 'unsupported'
}

let env = { win: globalThis.window }

export function refreshPermission() {
  notifyStore.permission = readPermission(env.win)
  return notifyStore.permission
}

// Asks the browser. Call it from a click, or the browser ignores it.
export async function requestPermission() {
  const N = env.win?.Notification
  if (!N || typeof N.requestPermission !== 'function') return refreshPermission()
  try {
    const r = await N.requestPermission()
    notifyStore.permission = r || N.permission
  } catch {
    refreshPermission()
  }
  return notifyStore.permission
}

// ctx: { $events, $prefs, $t, router, win, folders }
// folders is core's folder store (#layers/core/stores/folders.js). Its INBOX
// count changes on folder refreshes, list reloads and read marks, as well as
// on SSE events, so the title follows it too. The newest count wins, up or down.
// Returns uninstall(), for tests.
export function installNotify({ $events, $prefs, $t, router, win = globalThis.window, folders = null }) {
  env = { win }
  refreshPermission()
  const doc = win?.document

  const applyTitle = () => {
    if (!doc) return
    const t = titleWithCount(doc.title, inboxUnseen(), $t?.('notify.titleCount'))
    if (t !== doc.title) doc.title = t
  }

  const wantNotify = () => {
    let on = true
    try { on = $prefs.get('notify')?.browser !== false } catch { /* prefs not loaded: default on */ }
    return on && refreshPermission() === 'granted'
  }

  const inBackground = () => !doc || doc.hidden || (typeof doc.hasFocus === 'function' && !doc.hasFocus())

  const showNew = data => {
    if (!wantNotify() || !inBackground()) return
    const uid = Math.max(...data.uids)
    const n = data.uids.length
    const title = n > 1 ? $t('notify.newMany', { n }) : $t('notify.newMail', { from: data.from || $t('notify.unknownSender') })
    const body = n > 1 && data.from
      ? $t('notify.newest', { from: data.from, subject: data.subject || $t('notify.noSubject') })
      : data.subject || $t('notify.noSubject')
    try {
      const note = new win.Notification(title, { body, tag: `boomail-${data.folder}`, silent: true })
      note.onclick = () => {
        win.focus?.()
        router?.push(href('mail', { folder: data.folder, uid }))
        note.close?.()
      }
    } catch {
      // Some browsers only allow notifications from a service worker.
    }
  }

  const offs = [
    $events.on('folder', data => { applyFolder(data); applyTitle() }),
    $events.on('new', showNew),
    $events.on('session', () => { resetNotify(); applyTitle() })
  ]
  // A new UI language rewrites the count in its own words.
  if ($t && 'locale' in $t) offs.push(watch(() => $t.locale, applyTitle))
  if (folders) {
    offs.push(watch(() => {
      const f = folders.byPath(TITLE_FOLDER)
      return f ? [f.total, f.unseen] : null
    }, now => {
      if (!now) return
      applyFolder({ path: TITLE_FOLDER, total: now[0], unseen: now[1] })
      applyTitle()
    }, { immediate: true }))
  }

  // Pages may set their own title. Put the count back after each change.
  let observer = null
  const titleEl = doc?.querySelector?.('title')
  if (titleEl && typeof win.MutationObserver === 'function') {
    observer = new win.MutationObserver(applyTitle)
    observer.observe(titleEl, { childList: true, characterData: true, subtree: true })
  }
  const offRoute = router?.afterEach?.(() => Promise.resolve().then(applyTitle))

  return function uninstall() {
    for (const off of offs) off()
    observer?.disconnect()
    if (typeof offRoute === 'function') offRoute()
    resetNotify()
    applyTitle()
  }
}

// For sign out: forget the counts and clear the title.
export function clearNotify(win = env.win) {
  resetNotify()
  const doc = win?.document
  if (doc) doc.title = titleWithCount(doc.title, 0)
}
