// Message list state per folder (track R1). The list page keeps its page,
// sort key, rows, selection, scroll position and the row to focus here, so
// coming back from the message view shows the same list without a reload.
//
//   listFor(folder)            the state for one folder (created on first use)
//   isFresh(state, key, counts) true when the rows can be shown as they are
//   markStale(folder)          the next visit reloads (the reader may call it
//                              after it moves, deletes or flags a message)
//   patchFlags(folder, uid, flags)  change one cached row's flags
//   removeMessages(folder, uids)    drop cached rows
//   applyMoves(moves)          moves [{ folder, uid, target }] ran elsewhere
//                              (the AI pane): drop the moved rows and reload
//                              every folder they touched on the next visit
//
// Rows are fresh for FRESH_MS, while the request key (sort, dir, thread,
// page, size, filter) is the same, and while the folder's total and unseen counts
// match those seen at load time. Live counts come from core's folders store.

import { reactive } from 'vue'
import { onClear } from '#layers/core/stores/reset.js'

export const FRESH_MS = 2 * 60 * 1000

// moveTarget: the folder last chosen in the Move dropdown, for the session.
export const mailList = reactive({ folders: {}, moveTarget: '' })

function blank() {
  return {
    page: 1,
    size: null, // null: display.pageSize
    messages: [],
    total: 0,
    uidValidity: null,
    selected: [],
    scrollTop: 0,
    focus: null, // uid of the row to focus when the list shows again
    key: '',
    counts: null, // { total, unseen } of the folder when the rows were loaded
    loadedAt: 0,
    stale: false,
    filter: '' // the list toolbar's quick filter (Subject, From or To), searched on the server
  }
}

export function listFor(folder) {
  if (!mailList.folders[folder]) mailList.folders[folder] = blank()
  return mailList.folders[folder]
}

export function requestKey({ sort, dir, thread, page, size, q = '' }) {
  return JSON.stringify([sort, dir, !!thread, page, size, q])
}

export function isFresh(state, key, counts, now = Date.now()) {
  if (!state.loadedAt || state.stale || state.key !== key) return false
  if (now - state.loadedAt >= FRESH_MS) return false
  if (counts && state.counts && (counts.total !== state.counts.total || counts.unseen !== state.counts.unseen)) return false
  return true
}

export function markStale(folder) {
  if (mailList.folders[folder]) mailList.folders[folder].stale = true
}

export function patchFlags(folder, uid, flags) {
  const st = mailList.folders[folder]
  if (!st) return
  st.messages = st.messages.map(m => m.uid === uid ? { ...m, flags: { ...m.flags, ...flags } } : m)
}

export function removeMessages(folder, uids) {
  const st = mailList.folders[folder]
  if (!st) return
  const gone = new Set(uids)
  const before = st.messages.length
  st.messages = st.messages.filter(m => !gone.has(m.uid))
  st.selected = st.selected.filter(u => !gone.has(u))
  st.total = Math.max(0, st.total - (before - st.messages.length))
}

export function applyMoves(moves) {
  const from = new Map()
  for (const m of moves || []) {
    if (!from.has(m.folder)) from.set(m.folder, [])
    from.get(m.folder).push(m.uid)
    markStale(m.target)
  }
  for (const [folder, uids] of from) {
    removeMessages(folder, uids)
    markStale(folder)
  }
}

// A click on a folder in the folder pane clears its quick filter, so the
// folder opens showing all its mail. Takes effect at its next load.
export function clearFilter(folder) {
  const st = mailList.folders[folder]
  if (!st || !st.filter) return false
  st.filter = ''
  st.page = 1
  st.selected = []
  return true
}

// The list page registers how to reload the open list; the folder pane
// calls reloadList() for Refresh and for a click on the open folder.
let reloader = null

export function setListReloader(fn) {
  reloader = fn
  return () => { if (reloader === fn) reloader = null }
}

// Reloads the open list fresh (folder: only when it is that folder).
// Returns the load promise, or null when no list is showing.
export function reloadList(folder) {
  return reloader ? reloader(folder) || null : null
}

export function clearMailList() {
  mailList.folders = {}
  mailList.moveTarget = ''
}

onClear(clearMailList)
