<template lang="pug">
.folders-panel
  folders-display-settings
  .tools
    bm-button(icon="createFolder" :label="$t('folders.create')" :disabled="!tree" @click="openCreate")
    bm-button(icon="refresh" :title="$t('folders.refresh')" :disabled="loading" @click="load")
    bm-spinner(v-if="tree && !sizesLoaded" size="sm" :label="$t('folders.countingSizes')")
  .body
    bm-spinner(v-if="loading && !tree" size="lg")
    bm-empty-state(v-else-if="!tree && loadError" icon="error" :title="$t('folders.loadFailed')" :text="loadError")
      template(#actions)
        bm-button(icon="refresh" :label="$t('folders.retry')" @click="load")
    bm-empty-state(v-else-if="tree && !tree.folders.length" icon="empty" :title="$t('folders.empty')" :text="$t('folders.emptyText')")
    folders-table(
      v-else-if="tree"
      :folders="tree.folders" :delimiter="tree.delimiter" :sizes-loaded="sizesLoaded" :busy="busy"
      :threaded="threaded"
      @rename="openRename" @delete="openDelete" @subscribe="subscribe"
      @thread="toggleThread"
    )
  folders-edit-dialog(
    v-if="tree"
    :open="editOpen" :folder="editing" :folders="tree.folders" :delimiter="tree.delimiter"
    @close="editOpen = false" @saved="changed"
  )
  folders-delete-dialog(
    v-if="tree"
    :open="!!deleting" :folder="deleting" :folders="tree.folders" :delimiter="tree.delimiter"
    @close="deleting = null" @deleted="changed"
  )
</template>

<script>
import FoldersTable from './FoldersTable.vue'
import FoldersEditDialog from './FoldersEditDialog.vue'
import FoldersDeleteDialog from './FoldersDeleteDialog.vue'
import FoldersDisplaySettings from './FoldersDisplaySettings.vue'
import { savePrefs, toggled } from '../lib/prefs.js'

// The Folders section of Options: every folder with counts, sizes and subtotals. Create,
// rename, move, delete and subscribe. The tree loads first without sizes,
// so the page shows at once; sizes follow in a second request.
export default {
  name: 'FoldersPanel',
  components: { FoldersTable, FoldersEditDialog, FoldersDeleteDialog, FoldersDisplaySettings },
  data() {
    return {
      tree: null,
      loading: false,
      loadError: '',
      sizesLoaded: false,
      busy: '',
      editOpen: false,
      editing: null,
      deleting: null,
      seq: 0
    }
  },
  computed: {
    threaded() { return this.$prefs.get('list').threadFolders }
  },
  mounted() {
    this.load()
  },
  methods: {
    async load() {
      const seq = ++this.seq
      this.loading = true
      this.loadError = ''
      try {
        const tree = await this.$api.folders.list({ sizes: false })
        if (seq !== this.seq) return
        this.tree = tree
        this.sizesLoaded = false
      } catch (e) {
        if (seq !== this.seq) return
        this.loadError = this.$t.error(e)
        if (this.tree) this.$toast(this.loadError, { kind: 'error' })
        return
      } finally {
        if (seq === this.seq) this.loading = false
      }
      this.loadSizes(seq)
    },
    async loadSizes(seq) {
      try {
        const tree = await this.$api.folders.list({ sizes: true })
        if (seq !== this.seq) return
        this.tree = tree
        this.sizesLoaded = true
      } catch (e) {
        if (seq === this.seq) this.$toast(this.$t.error(e), { kind: 'error' })
      }
    },
    openCreate() {
      this.editing = null
      this.editOpen = true
    },
    openRename(folder) {
      this.editing = folder
      this.editOpen = true
    },
    openDelete(folder) {
      this.deleting = folder
    },
    changed() {
      this.editOpen = false
      this.editing = null
      this.deleting = null
      this.load()
    },
    toggleThread(folder, on) {
      return this.savePref('list', cur => ({ threadFolders: toggled(cur.threadFolders, folder.path, on) }))
    },
    async savePref(section, change) {
      try {
        await savePrefs(this.$prefs, section, change)
      } catch {
        this.$toast(this.$t('folders.prefsFailed'), { kind: 'error' })
      }
    },
    async subscribe(folder, subscribed) {
      this.busy = folder.path
      try {
        const { folder: next } = await this.$api.folders.update({ path: folder.path, subscribed })
        const list = this.tree.folders
        const i = list.findIndex(f => f.path === folder.path)
        if (i >= 0) list.splice(i, 1, { ...list[i], subscribed: next.subscribed })
        this.$toast(this.$t(subscribed ? 'folders.subscribed' : 'folders.unsubscribed', { name: folder.path }), { kind: 'success' })
      } catch (e) {
        this.$toast(e.code === 'FORBIDDEN' ? this.$t('folders.inboxSubscribed') : this.$t.error(e), { kind: 'error' })
      } finally {
        this.busy = ''
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.folders-panel
  display flex
  flex-direction column
  gap 1rem
  color var(--bm-text)

.tools
  display flex
  align-items center
  gap 0.5rem
</style>
