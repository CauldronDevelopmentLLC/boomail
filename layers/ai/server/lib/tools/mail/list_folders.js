// list_folders: every folder with its role and counts.

import { fitRows } from '#shared/ai-tools.js'

const MAX = 5000

export default {
  name: 'list_folders',
  async run(ctx) {
    const tree = await ctx.mailStore.listFolders({})
    const folders = tree.folders.slice(0, MAX).map(f => ({
      path: f.path, role: f.role ?? null, total: f.total, unseen: f.unseen, noSelect: !!f.noSelect
    }))
    return fitRows({ folders, truncated: tree.folders.length > MAX }, 'folders')
  }
}
