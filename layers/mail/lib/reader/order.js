// Previous and Next for the message view, in the order of the list the user
// came from. The list (track R1) keeps its rows per folder in
// stores/list.js; this reads them and tells the list what the reader did.

import { mailList, removeMessages, patchFlags, markStale } from '../../stores/list.js'

// { next, previous } in the list order, or null when the list does not hold
// this message (not loaded, or another page).
export function neighbours(folder, uid) {
  const rows = mailList.folders[folder]?.messages || []
  const i = rows.findIndex(m => m.uid === uid)
  if (i < 0) return null
  return { next: rows[i + 1]?.uid ?? null, previous: i > 0 ? rows[i - 1].uid : null }
}

// The message left the folder (deleted or moved): drop its row, and reload
// the list on the next visit so the page fills up again.
export function messageGone(folder, uid) {
  removeMessages(folder, [uid])
  markStale(folder)
}

// The reader changed flags (read, unread, flagged): update the cached row.
export function flagsChanged(folder, uid, flags) {
  patchFlags(folder, uid, flags)
}
