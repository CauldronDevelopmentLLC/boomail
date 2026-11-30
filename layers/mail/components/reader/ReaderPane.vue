<template lang="pug">
.reader-pane(:aria-label="$t('mail.reader.label')" role="region" :aria-busy="loading ? 'true' : 'false'")
  .state(v-if="loading && !message")
    bm-spinner(:label="$t('mail.reader.loading')")
  bm-empty-state(v-else-if="error && !message" icon="error" :title="$t('mail.reader.loadFailed')" :text="error")
    template(#actions)
      bm-button(icon="refresh" :label="$t('mail.reader.retry')" @click="load")
  template(v-else-if="message")
    reader-toolbar(
      :folder="folder"
      :folders="folders"
      :actions="registered"
      :flags="message.flags"
      :back-label="backLabel"
      :draft="isDraft"
      :images="imagesState"
      :images-off="message.html !== null && mode !== 'html'"
      :busy="busy"
      @run="runAction"
      @edit-draft="editDraft"
      @delete="remove"
      @move="move"
      @unseen="setSeen(false)"
      @seen="setSeen(true)"
      @toggle-images="showImages = !showImages"
      @source="sourceOpen = true"
      @print="print"
      @open="uid => $emit('open', uid)"
    )
    .scroll
      reader-header(:message="message" :display="display" @compose="composeTo")
      reader-receipt(
        v-if="message.mdn && !receiptDone"
        :to="message.mdn.to"
        :busy="sendingReceipt"
        @send="sendReceipt"
        @ignore="receiptDone = true"
      )
      reader-body(
        :html="message.html !== null"
        :text="message.text"
        :mode="mode"
        :cleaned="cleaned"
        :charset-notice="message.charsetNotice"
        @update:mode="mode = $event"
        @compose="composeTo"
        @key="e => $emit('key', e)"
      )
      reader-parts(
        :folder="folder"
        :uid="uid"
        :parts="message.parts"
        :used-cids="mode === 'html' ? cleaned.cids : []"
      )
    reader-source-dialog(:open="sourceOpen" :folder="folder" :uid="uid" @close="sourceOpen = false")
</template>

<script>
import { href } from '#shared/routes.js'
import { cleanHtml } from '../../utils/clean-html.js'
import { cidMap, readTheme } from '../../lib/reader/format.js'
import { neighbours, messageGone, flagsChanged } from '../../lib/reader/order.js'
import { applyMoves } from '../../stores/list.js'
import { READER_OWNER, publish, unpublish, onPageEvent, pageRef } from '../../lib/page-context.js'
import ReaderToolbar from './ReaderToolbar.vue'
import ReaderHeader from './ReaderHeader.vue'
import ReaderReceipt from './ReaderReceipt.vue'
import ReaderBody from './ReaderBody.vue'
import ReaderParts from './ReaderParts.vue'
import ReaderSourceDialog from './ReaderSourceDialog.vue'

// The reader pane on the mail page: <reader-pane folder uid folders>.
// Emits open(uid or null) to show another message (null: back to the list,
// as after Delete or Move) and changed()
// when flags or folder counts moved.
// For the AI pane it publishes { view: 'message', message: { folder, uid,
// uidValidity? } } to this.$pageContext (when there is one). When the pane
// accepts moves that take the open message away, it goes back to the list.
// Registered actions (compose's ids) that make no sense on a draft.
export const DRAFT_HIDDEN = Object.freeze(['reply', 'reply-all', 'forward', 'forward-attachment'])

export default {
  name: 'ReaderPane',
  components: { ReaderToolbar, ReaderHeader, ReaderReceipt, ReaderBody, ReaderParts, ReaderSourceDialog },
  props: {
    folder: { type: String, required: true },
    uid: { type: Number, required: true },
    folders: { type: Array, default: () => [] },
    // The list order, for next and previous. Default: the list prefs.
    sort: { type: String, default: null },
    dir: { type: String, default: null },
    thread: { type: Boolean, default: null },
    // Set on the message view: shows a Back button with this label.
    backLabel: { type: String, default: '' }
  },
  emits: ['open', 'changed', 'key'],
  data() {
    return {
      message: null,
      loading: false,
      error: '',
      busy: false,
      mode: 'text',
      showImages: false,
      serverNext: null,
      serverPrevious: null,
      receiptDone: false,
      sendingReceipt: false,
      sourceOpen: false
    }
  },
  computed: {
    // Neighbours in the order of the list the user came from; the server's
    // answer (list prefs order) when that list is not loaded.
    listNeighbours() {
      return neighbours(this.folder, this.uid)
    },
    next() {
      return this.listNeighbours ? this.listNeighbours.next : this.serverNext
    },
    previous() {
      return this.listNeighbours ? this.listNeighbours.previous : this.serverPrevious
    },
    display() {
      return this.$prefs.get('display')
    },
    order() {
      const list = this.$prefs.get('list')
      return {
        sort: this.sort || list.sort.field,
        dir: this.dir || list.sort.dir,
        thread: this.thread ?? list.threadFolders.includes(this.folder)
      }
    },
    cleaned() {
      if (!this.message || this.message.html === null || this.mode !== 'html') return { doc: '', remoteImages: 0, cids: [] }
      const map = cidMap(this.message.parts, part => this.partUrl(part))
      // Re-read the theme colours when the theme pref changes.
      void this.display.theme
      return cleanHtml(this.message.html, { cid: id => map.get(id) || null, showImages: this.showImages, theme: readTheme() })
    },
    // Remote images: 'shown', 'hidden' (blocked, can show) or 'none'.
    // Plain text keeps the toggle's state (the toolbar greys it out), so
    // going back to HTML shows the images again.
    imagesState() {
      if (this.showImages) return 'shown'
      if (this.mode !== 'html') return 'none'
      return this.cleaned.remoteImages > 0 ? 'hidden' : 'none'
    },
    // The open message is in the Drafts folder (role drafts).
    isDraft() {
      return this.folders.find(f => f.path === this.folder)?.role === 'drafts'
    },
    // The open message for the page context; uidValidity once it loaded.
    pagePart() {
      const m = this.message
      const loaded = m && m.folder === this.folder && m.uid === this.uid
      return { view: 'message', message: pageRef(this.folder, this.uid, loaded ? m.uidValidity : undefined) }
    },
    registered() {
      const ctx = this.context()
      return (this.$registry.messageActions || []).filter(a => {
        // A draft is edited, not replied to or forwarded.
        if (this.isDraft && DRAFT_HIDDEN.includes(a.id)) return false
        try {
          return !a.visible || a.visible(ctx)
        } catch {
          return false
        }
      })
    }
  },
  watch: {
    uid() { this.load() },
    folder() { this.load() },
    pagePart: {
      handler(part) { publish(this, READER_OWNER, part) },
      immediate: true
    }
  },
  mounted() {
    this.offMoves = onPageEvent(this, 'movesAccepted', e => this.movesAccepted(e.moves))
    this.load()
  },
  beforeUnmount() {
    this.offMoves?.()
    unpublish(this, READER_OWNER)
  },
  methods: {
    context() {
      return { folder: this.folder, uid: this.uid, message: this.message, folders: this.folders, $api: this.$api, $router: this.$router }
    },
    partUrl(part) {
      const url = this.$api.url('mail.part', { folder: this.folder, uid: this.uid, part })
      try {
        return new URL(url, window.location.href).href
      } catch {
        return url
      }
    },
    async load() {
      const want = { folder: this.folder, uid: this.uid }
      const id = this.loadId = (this.loadId || 0) + 1
      this.loading = true
      this.error = ''
      this.showImages = false
      this.receiptDone = false
      this.sourceOpen = false
      this.toggled = false
      this.serverNext = this.serverPrevious = null
      try {
        const m = await this.$api.mail.get(want)
        if (want.folder !== this.folder || want.uid !== this.uid) return
        this.message = m
        this.mode = m.show
        this.loading = false
        this.markSeen(m, id)
      } catch (err) {
        if (want.folder !== this.folder || want.uid !== this.uid) return
        this.message = null
        this.error = this.$t.error(err)
        this.loading = false
      }
    },
    // Marks the message read and learns its neighbours in the list order.
    async markSeen(m, id) {
      try {
        const r = await this.act('seen', [m.uid])
        if (id !== this.loadId) return
        this.serverNext = r.next
        this.serverPrevious = r.previous
        // Unless the user toggled Unread / Read meanwhile.
        if (!m.flags.seen && !this.toggled) {
          this.message = { ...this.message, flags: { ...this.message.flags, seen: true } }
          flagsChanged(this.folder, m.uid, { seen: true })
          this.$emit('changed')
        }
      } catch { /* the message still shows */ }
    },
    act(action, uids, target) {
      const body = { folder: this.folder, uids, action, ...this.order }
      if (target) body.target = target
      return this.$api.mail.actions(body)
    },
    async guarded(fn) {
      if (this.busy) return
      this.busy = true
      try {
        await fn()
      } catch (err) {
        this.$toast(this.$t('mail.reader.actionFailed', { error: this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.busy = false
      }
    },
    // After Delete or Move: back to the folder's list (open null), with the
    // message's row gone from the cached list.
    afterRemove() {
      messageGone(this.folder, this.uid)
      this.$emit('changed')
      this.$emit('open', null)
    },
    // The AI pane moved messages (they already ran). The cached lists drop
    // them; when the open message went, back to the list.
    movesAccepted(moves) {
      if (!Array.isArray(moves) || !moves.length) return
      applyMoves(moves)
      if (moves.some(m => m.folder === this.folder && m.uid === this.uid)) this.afterRemove()
      else this.$emit('changed')
    },
    remove() {
      return this.guarded(async () => {
        await this.act('delete', [this.uid])
        this.$toast(this.$t('mail.reader.deleted'), { kind: 'success' })
        this.afterRemove()
      })
    },
    move(target) {
      return this.guarded(async () => {
        await this.act('move', [this.uid], target)
        this.$toast(this.$t('mail.reader.moved', { folder: this.folderName(target) }), { kind: 'success' })
        this.afterRemove()
      })
    },
    // The Unread / Read toggle. Opening the message does not mark it read
    // again while it stays open (load runs only for another message).
    setSeen(seen) {
      this.toggled = true
      return this.guarded(async () => {
        await this.act(seen ? 'seen' : 'unseen', [this.uid])
        this.message = { ...this.message, flags: { ...this.message.flags, seen } }
        flagsChanged(this.folder, this.uid, { seen })
        this.$emit('changed')
      })
    },
    folderName(path) {
      return this.folders.find(f => f.path === path)?.name || path
    },
    async runAction(a) {
      try {
        await a.run(this.context())
      } catch (err) {
        this.$toast(this.$t('mail.reader.actionFailed', { error: this.$t.error(err) }), { kind: 'error' })
      }
    },
    // mail: { to, subject?, body? } from a mailto: link.
    editDraft() {
      this.$router.push(href('compose', { mode: 'draft', folder: this.folder, uid: this.uid }))
    },
    composeTo(mail) {
      this.$router.push(href('compose', { mode: 'new', ...mail }))
    },
    async sendReceipt() {
      this.sendingReceipt = true
      try {
        await this.$api.mail.mdn({ folder: this.folder, uid: this.uid })
        this.receiptDone = true
        this.message = { ...this.message, mdn: null, flags: { ...this.message.flags, mdnSent: true } }
        this.$toast(this.$t('mail.reader.receiptSent'), { kind: 'success' })
      } catch (err) {
        this.$toast(this.$t('mail.reader.actionFailed', { error: this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.sendingReceipt = false
      }
    },
    print() {
      const url = this.$router.resolve(href('print', {
        folder: this.folder, uid: this.uid, mode: this.mode
      })).href
      window.open(url, '_blank', 'noopener')
    }
  }
}
</script>

<style lang="stylus" scoped>
.reader-pane
  display flex
  flex-direction column
  height 100%
  min-height 0
  background var(--bm-background)
  color var(--bm-text)

.state
  display flex
  justify-content center
  padding 24px

.scroll
  flex 1
  min-height 0
  overflow auto
</style>
