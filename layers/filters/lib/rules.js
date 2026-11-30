// Editor helpers for the rule list. Pure functions, so the page stays small
// and the logic is tested without a DOM.

import { FIELDS } from '#shared/api/filters.js'
import { orderFolders } from '#layers/core/lib/folder-order.js'

export { FIELDS }

let next = 1
const key = () => `r${next++}`

// API rules -> editor rows. Each row gets a key for v-for.
export const toRows = rules => rules.map(r => ({ key: key(), field: r.field, header: r.header || '', value: r.value, folder: r.folder }))

// Editor rows -> API rules. header only for field "header"; text is trimmed.
export const toRules = rows => rows.map(r => r.field === 'header'
  ? { field: r.field, header: r.header.trim(), value: r.value, folder: r.folder }
  : { field: r.field, value: r.value, folder: r.folder })

export const newRow = (folder = '') => ({ key: key(), field: 'from', header: '', value: '', folder })

// Moves rows[i] by delta (-1 up, +1 down). Returns a new array.
export function move(rows, i, delta) {
  const j = i + delta
  if (i < 0 || i >= rows.length || j < 0 || j >= rows.length) return rows
  const out = rows.slice()
  ;[out[i], out[j]] = [out[j], out[i]]
  return out
}

export const remove = (rows, i) => rows.filter((_, k) => k !== i)

// Problems the editor shows before it sends anything: { [key]: { part, message } }.
// part is "value", "header" or "folder". Keeps the server's checks as the rule.
export function localErrors(rows, t = k => k) {
  const out = {}
  for (const r of rows) {
    if (r.field === 'header' && !r.header.trim()) out[r.key] = { part: 'header', message: t('filters.needHeader') }
    else if (!r.value) out[r.key] = { part: 'value', message: t('filters.needValue') }
    else if (!r.folder) out[r.key] = { part: 'folder', message: t('filters.needFolder') }
  }
  return out
}

// "rules[3]" or "rules[3].value" -> { index: 3, part: 'value' | null }, or null.
export function parseField(field) {
  const m = /^rules\[(\d+)\](?:\.(\w+))?/.exec(field || '')
  return m ? { index: Number(m[1]), part: m[2] || null } : null
}

// Rows whose text, header or folder holds the query (case-insensitive).
// Returns indexes into rows, so moves and removes work on the full list.
export function matching(rows, query) {
  const q = query.trim().toLowerCase()
  const all = rows.map((_, i) => i)
  if (!q) return all
  return all.filter(i => {
    const r = rows[i]
    return r.value.toLowerCase().includes(q) || r.folder.toLowerCase().includes(q) || r.header.toLowerCase().includes(q)
  })
}

// Folder tree (shared/api/folders.js) -> BmSelect options, in core's tree
// order (the same as the mail view): subscribed folders, INBOX, and any
// folder a rule uses. A stand-in parent (role null, no counts) and a group
// folder show, but cannot be picked.
// A rule's folder that is not in the tree stays in the list, marked, so
// the rule keeps it.
export function folderOptions(folders, rows = [], t = k => k, delimiter = '.') {
  const used = new Set(rows.map(r => r.folder).filter(Boolean))
  const opts = orderFolders(folders, { subscribedOnly: true, delimiter, keep: [...used] }).map(f => ({
    value: f.path, label: '\u00a0\u00a0'.repeat(f.depth) + f.name, ...(f.selectable ? {} : { disabled: true })
  }))
  const known = new Set(folders.map(f => f.path))
  const missing = [...used].filter(f => !known.has(f))
  return [...opts, ...missing.map(f => ({ value: f, label: t('filters.missingFolder', { folder: f }) }))]
}

export const sameRules = (a, b) => JSON.stringify(a) === JSON.stringify(b)
