<template lang="pug">
.folder-pane
  mail-folder-tree(
    v-if="store.list.length"
    :folders="ordered"
    :current="currentFolder"
    :collapsed="folderPrefs.collapsed"
    :unseen-notify="folderPrefs.unseenNotify"
    :unseen-type="folderPrefs.unseenType"
    @toggle="toggle"
    @pick="pick"
  )
  bm-empty-state(v-else-if="store.error" icon="error" :title="$t('mail.folders.loadFailed')" :text="$t.error(store.error)")
    template(#actions)
      bm-button(icon="refresh" :label="$t('mail.list.refresh')" @click="reload")
  bm-spinner(v-else)
</template>

<script>
import { href, PAGES } from '#shared/routes.js'
import { folders } from '#layers/core/stores/folders.js'
import MailFolderTree from './MailFolderTree.vue'
import { toggleCollapsed } from '../../lib/list/format.js'
import { reloadList, clearFilter } from '../../stores/list.js'

const MESSAGE_PATH = PAGES.message.path

// The folder pane, the left pane on every page (plugins/mail-sidebar.js
// registers it in the sidebar registry). It works on any route: a folder
// link goes to the mail list; the current folder is highlighted only on the
// mail and message pages, from the route's folder query. It uses core's
// folder store (loaded here when nobody has), saves collapse in prefs and
// offers a retry on error. Live counts reach the store through core's
// events plugin.
// A click on the open folder re-fetches the folder counts and reloads that
// folder's list. Checking every folder is the top bar button (MailCheckMail).
export default {
  name: 'MailFolderPane',
  components: { MailFolderTree },
  props: {
    // Overrides the folder taken from the route.
    current: { type: String, default: null }
  },
  data() {
    return { store: folders }
  },
  computed: {
    currentFolder() {
      if (this.current !== null) return this.current
      const route = this.$route
      if (!route) return ''
      const f = typeof route.query?.folder === 'string' ? route.query.folder : ''
      if (route.path === href('mail')) return f || 'INBOX'
      if (route.path === MESSAGE_PATH) return f
      return ''
    },
    // Subscribed folders in tree order, each under its parent (core's order).
    ordered() {
      return this.store.orderedSubscribed
    },
    folderPrefs() {
      return this.$prefs.get('folders')
    }
  },
  mounted() {
    if (!folders.loaded && !folders.loading) this.reload()
  },
  methods: {
    reload() {
      folders.load().catch(() => {})
    },
    // A click on a folder clears its quick filter (the search box), so it
    // shows all its mail. A click on the folder already open reloads it fresh.
    pick(path) {
      clearFilter(path)
      if (path !== this.currentFolder) return
      reloadList(path)
      folders.load().catch(() => {})
    },
    async toggle(path) {
      const p = this.folderPrefs
      await this.$prefs.set('folders', { ...p, collapsed: toggleCollapsed(p.collapsed, path) })
    }
  }
}
</script>

<style lang="stylus" scoped>
.folder-pane
  height 100%
  min-height 0
  display flex
  flex-direction column

.folder-pane > *
  flex 1
  min-height 0
</style>
