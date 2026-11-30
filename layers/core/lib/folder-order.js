// The folder tree in display order, for every layer that lists folders
// (the folder pane, Move to, the filter editor, search):
//
//   import { orderFolders } from '#layers/core/lib/folder-order.js'
//   orderFolders(folders, { subscribedOnly: true, delimiter: '.' })
//
// folders: the list from GET /api/folders (shared/api/folders.js).
// Each folder comes right after its parent, with its whole subtree.
// Siblings: INBOX first, then Drafts, Sent, Trash, Spam, Junk, Archive (by
// role), then the rest by name, case-insensitive and numeric (2 before 10).
// A folder whose parent is missing (not subscribed, or \NonExistent) gets a
// stand-in parent that cannot be selected.
//
// Options:
//   subscribedOnly  only subscribed folders, as SquirrelMail shows them.
//                   INBOX is always kept. An unsubscribed folder with a
//                   subscribed child shows only as its stand-in parent.
//   delimiter       the hierarchy delimiter (tree.delimiter); default '.'
//   keep            paths to keep even when unsubscribed (for example the
//                   folders that filter rules use)
//
// Each row is the folder with:
//   depth       0 for a top-level folder (level is set to the same value)
//   selectable  false for a group folder (noSelect) or a stand-in
//   placeholder true for a stand-in parent
// The old call orderFolders(folders, delimiter, options) also works.

export const ROLE_ORDER = Object.freeze(['inbox', 'drafts', 'sent', 'trash', 'spam', 'junk', 'archive'])

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const isInbox = f => f.path.toUpperCase() === 'INBOX'

function rank(f) {
  if (isInbox(f)) return -1
  const i = f.role ? ROLE_ORDER.indexOf(f.role) : -1
  return i < 0 ? ROLE_ORDER.length : i
}

export function orderFolders(all = [], options = {}, legacy = {}) {
  const opts = typeof options === 'string' ? { ...legacy, delimiter: options } : options || {}
  const { subscribedOnly = false, delimiter = '.', keep = [] } = opts
  const kept = new Set(keep)
  const list = subscribedOnly ? all.filter(f => f.subscribed || isInbox(f) || kept.has(f.path)) : all
  const known = new Map(all.map(f => [f.path, f]))
  const nodes = new Map()
  for (const f of list) nodes.set(f.path, { folder: f, kids: [] })

  const parentOf = f => {
    if (f.parent !== undefined && f.parent !== null) return f.parent
    const i = delimiter ? f.path.lastIndexOf(delimiter) : -1
    return f.parent === null || i <= 0 ? null : f.path.slice(0, i)
  }
  const roots = []
  const ensure = path => {
    if (nodes.has(path)) return nodes.get(path)
    const i = delimiter ? path.lastIndexOf(delimiter) : -1
    const real = known.get(path)
    const folder = {
      path,
      name: real ? real.name : i >= 0 ? path.slice(i + delimiter.length) : path,
      parent: real ? real.parent : i > 0 ? path.slice(0, i) : null,
      level: 0, role: null, total: 0, unseen: 0, subscribed: false, noSelect: true, placeholder: true
    }
    const node = { folder, kids: [] }
    nodes.set(path, node)
    attach(node)
    return node
  }
  const attach = node => {
    const p = parentOf(node.folder)
    if (p === null || p === node.folder.path) roots.push(node)
    else ensure(p).kids.push(node)
  }
  for (const f of list) attach(nodes.get(f.path))

  const cmp = (a, b) => rank(a.folder) - rank(b.folder) || byName.compare(a.folder.name, b.folder.name) ||
    byName.compare(a.folder.path, b.folder.path)
  const out = []
  const walk = (node, depth) => {
    const f = node.folder
    out.push({ ...f, level: depth, depth, selectable: !f.noSelect && !f.placeholder, placeholder: !!f.placeholder })
    node.kids.sort(cmp).forEach(k => walk(k, depth + 1))
  }
  roots.sort(cmp).forEach(n => walk(n, 0))
  return out
}

// The folder is the one with role (for example 'sent') or one of its
// subfolders. folders: the tree from GET /api/folders, each with path,
// parent and role.
export function underRole(folders, path, role) {
  const byPath = new Map((folders || []).map(f => [f.path, f]))
  const seen = new Set()
  for (let f = byPath.get(path); f && !seen.has(f.path); f = byPath.get(f.parent)) {
    if (f.role === role) return true
    seen.add(f.path)
  }
  return false
}
