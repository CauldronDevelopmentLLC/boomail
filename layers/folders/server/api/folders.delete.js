// DELETE /api/folders?path=: delete a folder, its subfolders and their mail.
import { remove } from '#shared/api/folders.js'
import { checkChangeable, deleteOrder, findFolder, followInPrefs } from '../lib/folders.js'

export default defineApiRoute(remove, async ({ event, query }) => {
  const store = useMailStore(event)
  const tree = await store.listFolders({})
  const folder = findFolder(tree, query.path, 'path')
  checkChangeable(tree, folder, 'deleted')
  for (const f of deleteOrder(tree, folder)) await store.deleteFolder(f.path)
  await followInPrefs(event, folder.path, null, tree.delimiter)
})
