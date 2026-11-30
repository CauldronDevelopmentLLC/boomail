<template lang="pug">
.reader-parts(v-if="files.length || images.length")
  section.files(v-if="files.length" :aria-label="$t('mail.reader.attachments')")
    bm-file-chip(
      v-for="p in files"
      :key="p.part"
      :name="p.filename || $t('mail.reader.part', { part: p.part })"
      :size="p.size"
      :href="url(p, true)"
      :removable="false"
    )
  section.images(v-if="images.length" :aria-label="$t('mail.reader.images')")
    figure(v-for="p in images" :key="p.part")
      img(:src="url(p, false)" :alt="p.filename" loading="lazy")
      figcaption {{ p.filename }}
</template>

<script>
import { isImage } from '../../lib/reader/format.js'

// Attachments as download chips, and image attachments shown below the
// body (always). Parts the HTML shows through cid: are left out.
export default {
  name: 'ReaderParts',
  props: {
    folder: { type: String, required: true },
    uid: { type: Number, required: true },
    parts: { type: Array, default: () => [] },
    usedCids: { type: Array, default: () => [] }
  },
  computed: {
    shown() {
      const used = new Set(this.usedCids)
      return this.parts.filter(p => !(p.contentId && used.has(p.contentId)))
    },
    files() {
      return this.shown
    },
    images() {
      return this.shown.filter(p => p.inline && isImage(p))
    }
  },
  methods: {
    url(p, download) {
      const q = { folder: this.folder, uid: this.uid, part: p.part }
      if (download) q.download = 1
      return this.$api.url('mail.part', q)
    }
  }
}
</script>

<style lang="stylus" scoped>
// A footer under the body: a thin line above it and the header's
// background, so the attachments stand apart from the message text.
.reader-parts
  padding 10px 14px 14px
  border-top 1px solid var(--bm-border)
  background var(--bm-list-header)
  color var(--bm-text)

.files
  display flex
  flex-wrap wrap
  gap 6px

.images
  display flex
  flex-direction column
  gap 10px
  margin-top 10px

figure
  margin 0

img
  max-width 100%
  height auto
  border 1px solid var(--bm-border)

figcaption
  font-size 0.85em
  color var(--bm-muted)
</style>
