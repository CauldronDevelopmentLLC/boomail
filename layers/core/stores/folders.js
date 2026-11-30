// The folder tree from GET /api/folders, shared by the mail view, the
// folders page, search and the filter editor. ordered and orderedSubscribed
// give it in display order (lib/folder-order.js). Live counts arrive as SSE
// "folder" events; core's events plugin calls applyCounts().

import { reactive, computed } from 'vue'
import { onClear } from './reset.js'
import { orderFolders } from '../lib/folder-order.js'

let api = null

export const folders = reactive({
  loaded: false,
  loading: false,
  error: null,
  delimiter: '.',
  list: [],

  // Reloads the tree. sizes: also fetch folder sizes.
  async load({ sizes = false } = {}) {
    folders.loading = true
    folders.error = null
    try {
      const tree = await api.folders.list({ sizes })
      folders.delimiter = tree.delimiter
      folders.list = tree.folders
      folders.loaded = true
      return tree
    } catch (err) {
      folders.error = err
      throw err
    } finally {
      folders.loading = false
    }
  },

  // The tree in display order (lib/folder-order.js), every folder or only
  // the subscribed ones (and INBOX).
  get ordered() { return ordered.value },
  get orderedSubscribed() { return orderedSubscribed.value },

  byPath(path) {
    return folders.list.find(f => f.path === path) || null
  }
})

const ordered = computed(() => orderFolders(folders.list, { delimiter: folders.delimiter }))
const orderedSubscribed = computed(() => orderFolders(folders.list, { delimiter: folders.delimiter, subscribedOnly: true }))

export function applyCounts({ path, total, unseen }) {
  const f = folders.list.find(x => x.path === path)
  if (f) {
    f.total = total
    f.unseen = unseen
  }
}

export function configureFolders({ api: a }) {
  api = a
}

export function clearFolders() {
  folders.loaded = false
  folders.loading = false
  folders.error = null
  folders.delimiter = '.'
  folders.list = []
}

onClear(clearFolders)
