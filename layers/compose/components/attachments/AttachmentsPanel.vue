<template lang="pug">
.attachments-panel
  bm-file-drop(:label="$t('compose.drop')" multiple paste @files="addFiles")
    .chips(v-if="items.length")
      bm-file-chip(
        v-for="item in items"
        :key="item.key"
        :name="item.name"
        :size="item.size"
        :progress="item.progress"
        :error="item.error"
        @remove="remove(item)"
      )
  p.size(v-if="showSize" :class="{ over }") {{ sizeText }}
</template>

<script>
// Many attachments at once: picker, drop and paste. Each file uploads on its
// own request, so each chip has its own progress and remove.
//
// On the compose page it needs no props: it reads and writes the page state
// from inject('compose') (attachments, and uploading: files still going up).
// Elsewhere, use v-model:
//   attachments-panel(v-model="attachments" @update:uploading="n => uploading = n")
// modelValue: the finished uploads [{ id, name, size, type }].
// A file that would push the message past the 40 MB limit (maxBytes, with
// the body text) does not upload; its chip says why.

import { MAX_BYTES, messageSize, formatSize } from '../../stores/drafts-size.js'

let nextKey = 1

export default {
  name: 'AttachmentsPanel',
  inject: { compose: { default: null } },
  props: {
    modelValue: { type: Array, default: undefined },
    maxBytes: { type: Number, default: undefined },
    body: { type: String, default: undefined },
    // The size budget ("Size 9.8 MB of 40 MB") below the drop zone.
    showSize: { type: Boolean, default: true }
  },
  emits: ['update:modelValue', 'update:uploading'],
  data() {
    return { items: [] }
  },
  computed: {
    given() {
      return this.modelValue ?? this.compose?.attachments ?? []
    },
    limit() {
      return this.maxBytes ?? this.compose?.maxBytes ?? MAX_BYTES
    },
    text() {
      return this.body ?? this.compose?.message?.body ?? ''
    },
    uploading() {
      return this.items.filter(i => i.progress !== null).length
    },
    size() {
      return messageSize(this.text, this.done.map(a => a.size))
    },
    over() {
      return this.size > this.limit
    },
    sizeText() {
      const size = formatSize(this.size), max = formatSize(this.limit)
      if (this.over) return this.$t('compose.sizeOver', { size, max })
      return this.$t('compose.sizeLeft', { size, max, left: formatSize(this.limit - this.size) })
    },
    done() {
      return this.items.filter(i => i.id && i.progress === null && !i.error)
        .map(({ id, name, size, type }) => ({ id, name, size, type }))
    }
  },
  watch: {
    given: { handler: 'adopt', immediate: true },
    uploading: {
      handler(n) {
        if (this.compose) this.compose.uploading = n
        this.$emit('update:uploading', n)
      },
      immediate: true
    }
  },
  created() {
    this.controllers = new Map()
  },
  beforeUnmount() {
    for (const c of this.controllers.values()) c.abort()
  },
  methods: {
    // Uploads the parent already has, such as forwarded attachments.
    adopt(list) {
      for (const a of list || []) {
        if (!this.items.some(i => i.id === a.id)) {
          this.items.push({ key: nextKey++, id: a.id, name: a.name, size: a.size, type: a.type, progress: null, error: '' })
        }
      }
    },
    emitDone() {
      const done = this.done
      if (this.modelValue === undefined && this.compose) this.compose.attachments = done
      this.$emit('update:modelValue', done)
    },
    addFiles(files) {
      for (const file of files || []) {
        const item = {
          key: nextKey++, id: null, name: file.name || 'pasted-image.png', size: file.size,
          type: file.type || 'application/octet-stream', progress: 0, error: ''
        }
        const taken = this.items.filter(i => !i.error).map(i => i.size)
        if (messageSize(this.text, [...taken, item.size]) > this.limit) {
          item.progress = null
          item.error = this.$t('compose.noRoom')
          this.items.push(item)
          continue
        }
        this.items.push(item)
        this.upload(this.items[this.items.length - 1], file)
      }
    },
    async upload(item, file) {
      const controller = new AbortController()
      this.controllers.set(item.key, controller)
      try {
        const r = await this.$api.compose.upload([file], {
          signal: controller.signal,
          onProgress: (loaded, total) => {
            if (total > 0) item.progress = Math.min(99, Math.round(loaded / total * 100))
          }
        })
        const a = r.attachments[0]
        Object.assign(item, { id: a.id, name: a.name, size: a.size, type: a.type, progress: null })
        if (!this.items.includes(item)) {
          // Removed while the last bytes went up.
          this.$api.compose.removeUpload({ id: a.id }).catch(() => {})
          return
        }
        this.emitDone()
      } catch (err) {
        if (controller.signal.aborted) return
        item.progress = null
        if (err?.code === 'TOO_LARGE') item.error = this.$t('compose.tooLarge')
        else if (err?.code) item.error = this.$t.error(err)
        else item.error = this.$t('compose.uploadFailed')
      } finally {
        this.controllers.delete(item.key)
      }
    },
    async remove(item) {
      this.items = this.items.filter(i => i !== item)
      const c = this.controllers.get(item.key)
      if (c) {
        c.abort()
        this.controllers.delete(item.key)
      }
      if (item.id && item.progress === null) {
        this.emitDone()
        try {
          await this.$api.compose.removeUpload({ id: item.id })
        } catch {
          // Already gone on the server.
        }
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.attachments-panel
  color var(--bm-text)

.size
  margin 0.25rem 0 0
  font-size 0.875em
  font-variant-numeric tabular-nums
  color var(--bm-muted)
  &.over
    color var(--bm-error)

.chips
  display flex
  flex-wrap wrap
  gap 0.5rem
  margin-top 0.5rem
</style>
