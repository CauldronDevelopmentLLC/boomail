<template lang="pug">
//- bm-compact-on-phone: on a phone every button and tab shows its icon only.
.message-view.bm-compact-on-phone
  reader-pane(
    v-if="uid"
    ref="pane"
    :folder="folder"
    :uid="uid"
    :folders="ordered"
    :back-label="$t('mail.reader.back')"
    @open="open"
    @changed="refreshFolders"
    @key="onKey"
  )
  bm-empty-state(v-else icon="error" :title="$t('mail.reader.loadFailed')")
    template(#actions)
      bm-button(icon="backToList" :label="$t('mail.reader.back')" @click="back")
</template>

<script>
import { href } from '#shared/routes.js'
import { folders } from '#layers/core/stores/folders.js'
import { backToList } from '#layers/core/lib/return-to-list.js'
import ReaderPane from '../../components/reader/ReaderPane.vue'

// The message view at /message?folder=&uid=. Core's default layout puts the
// folder pane beside it; this page renders only the message. Back returns to
// the folder's list. On phones every button and tab shows its icon only
// (the kit's bm-compact-on-phone class); the label stays the accessible
// name and the tooltip.
// Keys: Escape or Backspace go back; j or Right go to the next message,
// k or Left to the previous one.
export default {
  name: 'MailMessagePage',
  components: { ReaderPane },
  data() {
    return { folderStore: folders }
  },
  computed: {
    folder() {
      const f = this.$route.query.folder
      return typeof f === 'string' && f ? f : 'INBOX'
    },
    uid() {
      const n = Number(this.$route.query.uid)
      return Number.isInteger(n) && n > 0 ? n : null
    },
    // Subscribed folders in tree order, as in the folder pane and the list.
    ordered() {
      return folders.orderedSubscribed
    }
  },
  mounted() {
    this.keys = e => this.onKey(e)
    window.addEventListener('keydown', this.keys)
    if (!folders.loaded && !folders.loading) folders.load().catch(() => {})
  },
  beforeUnmount() {
    window.removeEventListener('keydown', this.keys)
  },
  methods: {
    // Another message in this folder (replace, so Back still goes to the
    // list), or back to the list for null.
    open(uid) {
      if (!uid) return this.back()
      this.$router.replace(href('message', { folder: this.folder, uid }))
    },
    // Back, Delete and Move: to this folder's list, the same way compose
    // goes back after Send (core's lib/return-to-list.js). Browser Back when
    // the list is the page before, so history stays short.
    back() {
      const prev = typeof window !== 'undefined' ? window.history.state?.back : null
      if (prev && this.isListOf(prev)) this.$router.back()
      else backToList(this.$router, this.folder)
    },
    // Was the previous route this folder's list?
    isListOf(path) {
      try {
        const u = new URL(path, 'http://x')
        return u.pathname === '/' && (u.searchParams.get('folder') || 'INBOX') === this.folder
      } catch {
        return false
      }
    },
    refreshFolders() {
      folders.load().catch(() => {})
    },
    onKey(e) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      const t = e.target
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return
      if (document.querySelector('[role="dialog"], [role="menu"]')) return
      const pane = this.$refs.pane
      const go = uid => { if (uid) this.open(uid) }
      switch (e.key) {
        case 'Escape':
        case 'Backspace':
          e.preventDefault()
          return this.back()
        case 'j':
        case 'ArrowRight':
          e.preventDefault()
          return go(pane?.next)
        case 'k':
        case 'ArrowLeft':
          e.preventDefault()
          return go(pane?.previous)
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.message-view
  height 100%
  min-height 0
  display flex
  flex-direction column
</style>
