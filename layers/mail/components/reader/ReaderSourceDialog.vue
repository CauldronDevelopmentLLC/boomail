<template lang="pug">
bm-dialog(:open="open" :title="$t('mail.reader.source')" icon="viewSource" size="lg" @close="$emit('close')")
  bm-spinner(v-if="loading" :label="$t('mail.reader.sourceLoading')")
  p.error(v-else-if="error" role="alert") {{ error }}
  pre.source(v-else tabindex="0") {{ text }}
  template(#actions)
    bm-button(icon="download" :label="$t('mail.reader.download')" :disabled="!text" @click="download")
    bm-button(icon="close" :label="$t('mail.reader.close')" @click="$emit('close')")
</template>

<script>
// View source: the raw message as text, loaded when the dialog opens.
export default {
  name: 'ReaderSourceDialog',
  props: {
    open: { type: Boolean, default: false },
    folder: { type: String, required: true },
    uid: { type: Number, required: true }
  },
  emits: ['close'],
  data() {
    return { text: '', loading: false, error: '' }
  },
  watch: {
    open: { immediate: true, handler(v) { if (v) this.load() } },
    uid() { this.text = '' }
  },
  methods: {
    async load() {
      this.loading = true
      this.error = ''
      try {
        this.text = await this.$api.mail.source({ folder: this.folder, uid: this.uid })
      } catch (err) {
        this.error = this.$t.error(err)
      } finally {
        this.loading = false
      }
    },
    download() {
      const blob = new Blob([this.text], { type: 'message/rfc822' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `message-${this.uid}.eml`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    }
  }
}
</script>

<style lang="stylus" scoped>
.source
  margin 0
  max-height 70vh
  overflow auto
  font-family ui-monospace, SFMono-Regular, Menlo, Consolas, monospace
  font-size 0.85em
  white-space pre-wrap
  overflow-wrap anywhere
  color var(--bm-text)

.error
  color var(--bm-error)
</style>
