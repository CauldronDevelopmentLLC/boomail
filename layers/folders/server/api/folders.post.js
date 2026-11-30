// POST /api/folders: create a folder under parent (null for top level).
import { create } from '#shared/api/folders.js'
import { checkFree, checkName, checkParent, joinPath, reload } from '../lib/folders.js'

export default defineApiRoute(create, async ({ event, body }) => {
  const store = useMailStore(event)
  const tree = await store.listFolders({})
  const name = checkName(body.name, tree.delimiter)
  checkParent(tree, body.parent, null)
  const path = joinPath(body.parent, name, tree.delimiter)
  checkFree(tree, path)
  await store.createFolder(path)
  return { folder: await reload(store, path) }
})
