// PATCH /api/folders: rename or move a folder, and subscribe or unsubscribe it.
import { BoomailError } from '#shared/errors.js'
import { update } from '#shared/api/folders.js'
import { checkChangeable, checkFree, checkName, checkParent, findFolder, followInPrefs, joinPath, reload } from '../lib/folders.js'

export default defineApiRoute(update, async ({ event, body }) => {
  const store = useMailStore(event)
  const tree = await store.listFolders({})
  const folder = findFolder(tree, body.path, 'path')
  let path = folder.path

  if (body.name !== undefined || body.parent !== undefined) {
    const name = body.name !== undefined ? checkName(body.name, tree.delimiter) : folder.name
    const parent = body.parent !== undefined ? body.parent : folder.parent
    const next = joinPath(parent, name, tree.delimiter)
    if (next !== folder.path) {
      checkChangeable(tree, folder, 'renamed')
      checkParent(tree, parent, folder)
      checkFree(tree, next)
      await store.renameFolder(folder.path, next)
      await followInPrefs(event, folder.path, next, tree.delimiter)
      path = next
    }
  }

  if (body.subscribed !== undefined && body.subscribed !== folder.subscribed) {
    if (folder.role === 'inbox' && !body.subscribed) {
      throw new BoomailError('FORBIDDEN', 'INBOX is always subscribed.', { field: 'subscribed' })
    }
    await store.subscribeFolder(path, body.subscribed)
  }

  return { folder: await reload(store, path) }
})
