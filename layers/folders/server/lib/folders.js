// Checks shared by the folders routes. The routes ask the MailStore for the
// tree before each change, so every check runs against the server's state.

import { BoomailError } from '#shared/errors.js'
import { descendants, isInside, isProtected, joinPath, nameProblem } from '../../lib/tree.js'

const NAME_MESSAGES = {
  empty: 'Enter a folder name.',
  delimiter: 'The name cannot contain "{d}".',
  dots: 'The name cannot be "." or "..".'
}

export function findFolder(tree, path, field) {
  const f = tree.folders.find(x => x.path === path)
  if (!f) throw new BoomailError('NOT_FOUND', `Folder ${path} not found.`, { field })
  return f
}

export function checkName(name, delimiter) {
  const p = nameProblem(name, delimiter)
  if (p) throw new BoomailError('BAD_REQUEST', NAME_MESSAGES[p].replace('{d}', delimiter), { field: 'name' })
  return name.trim()
}

// IMAP treats INBOX in any case as INBOX.
const samePath = (a, b) => a === b || (a.toUpperCase() === 'INBOX' && b.toUpperCase() === 'INBOX')

export function checkFree(tree, path) {
  if (tree.folders.some(f => samePath(f.path, path))) {
    throw new BoomailError('FOLDER_EXISTS', `A folder named ${path} already exists.`, { field: 'name' })
  }
}

export function checkParent(tree, parent, moving) {
  if (parent === null) return
  findFolder(tree, parent, 'parent')
  if (moving && (parent === moving.path || isInside(parent, moving.path, tree.delimiter))) {
    throw new BoomailError('BAD_REQUEST', 'A folder cannot move into itself.', { field: 'parent' })
  }
}

export function checkChangeable(tree, folder, verb) {
  if (isProtected(tree.folders, folder, tree.delimiter)) {
    const what = folder.role ? 'Special folders' : 'Folders that hold a special folder'
    throw new BoomailError('FORBIDDEN', `${what} cannot be ${verb}.`, { field: 'path' })
  }
}

// The folder at path after a change, as the store lists it now.
export async function reload(store, path) {
  const tree = await store.listFolders({})
  const f = tree.folders.find(x => x.path === path)
  if (!f) throw new BoomailError('INTERNAL', `Folder ${path} is missing after the change.`)
  return f
}

// Deepest first, so each folder is empty of subfolders when it goes.
export function deleteOrder(tree, folder) {
  const below = descendants(tree.folders, folder.path, tree.delimiter).sort((a, b) => b.level - a.level)
  return [...below, folder]
}

export { joinPath }

// Paths in the folder display prefs (list.threadFolders, folders.collapsed)
// follow a rename or move (to is the new path) or go away on delete (to is
// null), subfolders included. Each section is written whole, and only when it
// changes. A prefs write that fails does not undo the folder change, so it is
// logged and the route still succeeds. Sieve rules are the filters layer's job.
const PREF_LISTS = [['list', 'threadFolders'], ['folders', 'collapsed']]

export function movePaths(paths, from, to, delimiter) {
  const out = []
  for (const p of paths) {
    const hit = p === from || p.startsWith(from + delimiter)
    if (!hit) out.push(p)
    else if (to !== null) out.push(to + p.slice(from.length))
  }
  return [...new Set(out)]
}

export async function followInPrefs(event, from, to, delimiter) {
  for (const [section, key] of PREF_LISTS) {
    try {
      const prefs = usePrefs(event, section)
      const value = prefs.get()
      const next = movePaths(value[key], from, to, delimiter)
      if (next.length === value[key].length && next.every((p, i) => p === value[key][i])) continue
      await prefs.set({ ...value, [key]: next })
    } catch (err) {
      console.error(`folders: could not update prefs ${section}.${key}`, err)
    }
  }
}
