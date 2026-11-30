<template lang="pug">
mail-list-pane(
  :folder="folder"
  :folders="ordered"
  @open="open"
  @changed="reloadFolders"
)
</template>

<script>
import { href } from '#shared/routes.js'
import { folders } from '#layers/core/stores/folders.js'
import { takeListReload } from '#layers/core/lib/return-to-list.js'
import { markStale } from '../stores/list.js'
import MailListPane from '../components/list/MailListPane.vue'

// The list view at /. The folder pane is core's sidebar (see
// plugins/mail-sidebar.js); this page is the message list only. ?folder=
// picks the folder (INBOX by default). Opening a message goes to the
// message view; an old link with ?uid= goes there too.
export default {
  name: 'MailIndexPage',
  components: { MailListPane },
  data() {
    return { store: folders }
  },
  computed: {
    // The same folders and order as the folder pane, for the Move dropdown.
    ordered() {
      return this.store.orderedSubscribed
    },
    folder() {
      const f = this.$route.query.folder
      return typeof f === 'string' && f ? f : 'INBOX'
    }
  },
  created() {
    // Back from Send, Save draft, Discard, Delete or Move: the mail changed,
    // so the list loads fresh instead of showing cached rows.
    if (takeListReload()) markStale(this.folder)
    const uid = Number(this.$route.query.uid)
    if (Number.isInteger(uid) && uid > 0) this.$router.replace(href('message', { folder: this.folder, uid }))
  },
  mounted() {
    if (!folders.loaded && !folders.loading) this.reloadFolders()
  },
  methods: {
    // Enter on a row. In Drafts it continues the draft in compose.
    open(uid) {
      if (!uid) return
      const drafts = folders.byPath(this.folder)?.role === 'drafts'
      this.$router.push(drafts ? href('compose', { mode: 'draft', folder: this.folder, uid }) : href('message', { folder: this.folder, uid }))
    },
    reloadFolders() {
      return folders.load().catch(() => {})
    }
  }
}
</script>

<style lang="stylus" scoped>
.list-pane
  height 100%
</style>
