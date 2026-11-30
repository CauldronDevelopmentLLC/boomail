// Folder tree helpers shared by the folders page and the folders routes.
// A tree is the folders.list response: { delimiter, folders: [folder] },
// flat and in display order, each parent before its children.

export const joinPath = (parent, name, delimiter) => parent ? `${parent}${delimiter}${name}` : name

export const isInside = (path, ancestor, delimiter) => path.startsWith(ancestor + delimiter)

// Every folder below path, in tree order.
export const descendants = (folders, path, delimiter) => folders.filter(f => isInside(f.path, path, delimiter))

export const hasChildren = (folders, path, delimiter) => folders.some(f => isInside(f.path, path, delimiter))

// Checks a new folder name. Returns '' when it is fine, else an error key:
// 'empty', 'delimiter' or 'dots'.
export function nameProblem(name, delimiter) {
  const n = String(name ?? '').trim()
  if (!n) return 'empty'
  if (n.includes(delimiter)) return 'delimiter'
  if (n === '.' || n === '..') return 'dots'
  return ''
}

// Size and message subtotals: each folder plus everything below it.
// Returns Map path -> { size, total, unseen, children: number }.
export function subtotals(folders, delimiter) {
  const out = new Map(folders.map(f => [f.path, { size: 0, total: 0, unseen: 0, children: 0 }]))
  for (const f of folders) {
    for (const [path, sum] of out) {
      if (path !== f.path && !isInside(f.path, path, delimiter)) continue
      sum.size += f.size || 0
      sum.total += f.total
      sum.unseen += f.unseen
      if (path !== f.path) sum.children++
    }
  }
  return out
}

// Sums over every folder.
export function grandTotal(folders) {
  return folders.reduce((t, f) => ({
    size: t.size + (f.size || 0), total: t.total + f.total, unseen: t.unseen + f.unseen
  }), { size: 0, total: 0, unseen: 0 })
}

// True when the folder is special, or holds a special folder, so renaming or
// deleting it would move or remove a special folder.
export function isProtected(folders, folder, delimiter) {
  if (folder.role) return true
  return descendants(folders, folder.path, delimiter).some(f => f.role)
}

// Folders a folder can move under: not itself and not its own subfolders.
// moving is null when creating.
export function parentChoices(folders, moving, delimiter) {
  if (!moving) return folders
  return folders.filter(f => f.path !== moving.path && !isInside(f.path, moving.path, delimiter))
}

// The parent new folders go under by default. When the user's folders live
// under INBOX (INBOX.Sent, INBOX.Lists), that is INBOX; otherwise top level.
export function defaultParent(folders, delimiter) {
  const inbox = folders.find(f => f.role === 'inbox')
  if (!inbox) return null
  return folders.some(f => f.parent === inbox.path && isInside(f.path, inbox.path, delimiter)) ? inbox.path : null
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

// 1536 -> "1.5 KB". Whole numbers below 10 KB keep one decimal.
export function formatSize(bytes) {
  if (bytes === undefined || bytes === null) return ''
  let v = bytes, u = 0
  while (v >= 1024 && u < UNITS.length - 1) { v /= 1024; u++ }
  if (u === 0) return `${v} B`
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${UNITS[u]}`
}
