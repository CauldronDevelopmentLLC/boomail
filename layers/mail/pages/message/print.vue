<template lang="pug">
.print-view
  bm-spinner(v-if="loading" :label="$t('mail.reader.loading')")
  bm-empty-state(v-else-if="error" icon="error" :title="$t('mail.reader.loadFailed')" :text="error")
  article(v-else-if="message")
    .tools
      bm-button(
        v-if="mode === 'html' && cleaned.remoteImages && !showImages"
        icon="showImages"
        :label="$t('mail.reader.showImages')"
        :title="$t('mail.reader.tip.showImages')"
        data-action="show-images"
        @click="showImages = true"
      )
      bm-button(icon="print" :label="$t('mail.reader.print')" @click="print")
    reader-header(:message="message" :display="display")
    reader-body(
      :html="message.html !== null"
      :text="message.text"
      :mode="mode"
      :cleaned="cleaned"
      :charset-notice="message.charsetNotice"
      @update:mode="mode = $event"
      @ready="ready"
    )
    reader-parts(
      :folder="folder"
      :uid="uid"
      :parts="message.parts"
      :used-cids="mode === 'html' ? cleaned.cids : []"
    )
</template>

<script>
import { cleanHtml } from '../../utils/clean-html.js'
import { cidMap } from '../../lib/reader/format.js'
import ReaderHeader from '../../components/reader/ReaderHeader.vue'
import ReaderBody from '../../components/reader/ReaderBody.vue'
import ReaderParts from '../../components/reader/ReaderParts.vue'

// No top bar or nav: core's bare layout. Nuxt reads this macro at build time.
definePageMeta({ layout: 'bare' })

// Print view: href('print', { folder, uid, mode }). Remote images always start
// hidden: the images query parameter is ignored, so a crafted link cannot load
// them. The user can click Show images here, then Print again. The
// reader opens it in a new tab. It prints once the body has loaded.
export default {
  name: 'MailPrintPage',
  components: { ReaderHeader, ReaderBody, ReaderParts },
  data() {
    return { message: null, loading: true, error: '', mode: 'text', showImages: false, printed: false }
  },
  computed: {
    folder() {
      const f = this.$route.query.folder
      return typeof f === 'string' && f ? f : 'INBOX'
    },
    uid() {
      const n = Number(this.$route.query.uid)
      return Number.isInteger(n) && n > 0 ? n : 0
    },
    display() {
      return this.$prefs.get('display')
    },
    cleaned() {
      if (!this.message || this.message.html === null || this.mode !== 'html') return { doc: '', remoteImages: 0, cids: [] }
      const map = cidMap(this.message.parts, part => new URL(
        this.$api.url('mail.part', { folder: this.folder, uid: this.uid, part }), window.location.href).href)
      return cleanHtml(this.message.html, { cid: id => map.get(id) || null, showImages: this.showImages })
    }
  },
  async mounted() {
    try {
      const m = await this.$api.mail.get({ folder: this.folder, uid: this.uid })
      this.mode = this.$route.query.mode === 'text' || m.html === null ? 'text' : m.show
      this.message = m
      document.title = m.subject || this.$t('mail.reader.printTitle')
    } catch (err) {
      this.error = this.$t.error(err)
    } finally {
      this.loading = false
    }
  },
  methods: {
    ready() {
      if (this.printed) return
      this.printed = true
      setTimeout(() => this.print(), 300)
    },
    print() {
      window.print()
    }
  }
}
</script>

<style lang="stylus" scoped>
.print-view
  max-width 800px
  margin 0 auto
  padding 12px
  background var(--bm-background)
  color var(--bm-text)

.tools
  display flex
  justify-content flex-end
  gap 6px
</style>

<style lang="stylus">
// Leave out the print button on paper.
@media print
  .print-view .tools
    display none
</style>
