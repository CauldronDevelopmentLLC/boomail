// Pure helpers for the folder tree and the message list (track R1).
// No Vue, no Nuxt: the components and the tests import them.

import { COLUMNS } from '#shared/prefs/list.js'
import messages from './messages.js'

export const PAGE_SIZES = Object.freeze([50, 100, 200, 500, 1000])

// Folder role -> kit object icon.
const ROLE_ICONS = { inbox: 'inbox', drafts: 'drafts', sent: 'sent', trash: 'trash', spam: 'spam', junk: 'spam', archive: 'folder' }

export function folderIcon(folder, hasKids = false) {
  if (folder.role && ROLE_ICONS[folder.role]) return ROLE_ICONS[folder.role]
  if (folder.noSelect || hasKids) return 'folderGroup'
  return 'folder'
}

// Paths that have at least one child in the tree.
export function parentPaths(folders) {
  const out = new Set()
  for (const f of folders) if (f.parent) out.add(f.parent)
  return out
}

// The tree in display order, without the children of collapsed folders.
// The server already sends special folders first and parents before children.
export function visibleFolders(folders, collapsed = []) {
  const closed = new Set(collapsed)
  const byPath = new Map(folders.map(f => [f.path, f]))
  const hidden = f => {
    for (let p = f.parent; p; p = byPath.get(p)?.parent) if (closed.has(p)) return true
    return false
  }
  return folders.filter(f => !hidden(f))
}

// The unseen and total counts to show for one folder, from the folders prefs.
// Returns null when the folder shows no count.
export function folderCount(folder, { unseenNotify = 'all', unseenType = 'unseen' } = {}) {
  if (unseenNotify === 'none') return null
  if (unseenNotify === 'inbox' && folder.role !== 'inbox') return null
  if (unseenType === 'both') return { unseen: folder.unseen, total: folder.total }
  return folder.unseen ? { unseen: folder.unseen, total: null } : null
}

export function toggleCollapsed(collapsed, path) {
  return collapsed.includes(path) ? collapsed.filter(p => p !== path) : [...collapsed, path]
}

// Columns from the list prefs, in the user's order, known names only, once each.
export function listColumns(prefs) {
  const want = Array.isArray(prefs?.columns) && prefs.columns.length ? prefs.columns : ['flags', 'from', 'date', 'subject', 'size']
  return [...new Set(want.filter(c => COLUMNS.includes(c)))]
}

export function isThreaded(prefs, folder) {
  return Array.isArray(prefs?.threadFolders) && prefs.threadFolders.includes(folder)
}

export function setThreaded(prefs, folder, on) {
  const rest = (prefs.threadFolders || []).filter(f => f !== folder)
  return { ...prefs, threadFolders: on ? [...rest, folder] : rest }
}

export function addressText(list) {
  if (!list || !list.length) return ''
  return list.map(a => a.name || a.address).join(', ')
}

// "212 KB". t: this.$t (default: the English text); locale: $t.tag, for
// the digits.
export function sizeText(bytes, { t, locale = 'en-US' } = {}) {
  const num = (v, digits = 0) => new Intl.NumberFormat(locale || 'en-US', {
    minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false
  }).format(v)
  const say = (key, n) => (t ? t(`mail.${key}`, { n }) : messages[key].replace('{n}', n))
  if (bytes < 1024) return say('list.size.bytes', num(bytes))
  if (bytes < 1024 * 1024) return say('list.size.kb', num(Math.round(bytes / 1024)))
  return say('list.size.mb', num(bytes / 1024 / 1024, 1))
}

// The date for a list row: always "Nov 16, 2026", in the user's timezone
// (display.timezone), whatever the message's age. display.dateFormat
// and hour24 do not change the list. locale: the UI language tag ($t.tag).
export function listDate(iso, display = {}, locale = 'en-US') {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat(locale || 'en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: safeZone(display.timezone) }).format(d)
}

// The full date and time for the date tooltip, for example
// "Mon, Nov 16, 2026, 10:42 AM PST". hour24 picks the clock.
export function listDateTitle(iso, display = {}, locale = 'en-US') {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat(locale || 'en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
    hour12: !display.hour24, timeZoneName: 'short', timeZone: safeZone(display.timezone)
  }).format(d)
}

function safeZone(zone) {
  if (!zone) return undefined
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    return undefined
  }
}

// Move dropdown options from folders in tree order (core's orderFolders):
// every folder but the current one, indented by depth. Group folders and
// stand-in parents are shown but cannot be picked.
export function targetOptions(folders, current) {
  return folders
    .filter(f => f.path !== current)
    .map(f => ({ value: f.path, label: '\u00a0\u00a0'.repeat(f.depth ?? f.level) + f.name, disabled: f.selectable === false || !!f.noSelect }))
}

// Column -> the sort field its header sorts by. Date sorts by arrival time,
// which the server sorts fast from its index.
export const COLUMN_SORT = Object.freeze({ from: 'from', to: 'to', date: 'arrival', subject: 'subject', size: 'size' })

// The folder tree order now lives in core (one order for every layer).
// Re-exported for code that still imports it from here; new code uses
// core's store getters folders.ordered and folders.orderedSubscribed.

// The page numbers to show in the pager, SquirrelMail style: every page
// when there are few, else the first and last `edge` pages and `around`
// pages on each side of the current one, with 'gap' where pages are left
// out. A gap of a single page shows that page instead.
//   pageWindow(50, 178) -> [1, 2, 3, 'gap', 48, 49, 50, 51, 52, 'gap', 176, 177, 178]
export function pageWindow(page, pages, { edge = 3, around = 2 } = {}) {
  if (!(pages >= 1)) return []
  const cur = Math.min(Math.max(1, page), pages)
  const keep = new Set()
  for (let i = 1; i <= Math.min(edge, pages); i++) keep.add(i)
  for (let i = Math.max(1, pages - edge + 1); i <= pages; i++) keep.add(i)
  for (let i = Math.max(1, cur - around); i <= Math.min(pages, cur + around); i++) keep.add(i)
  const sorted = [...keep].sort((a, b) => a - b)
  const out = []
  for (const n of sorted) {
    const prev = out.length ? out[out.length - 1] : 0
    if (n - prev === 2) out.push(prev + 1)
    else if (n - prev > 2) out.push('gap')
    out.push(n)
  }
  return out
}
