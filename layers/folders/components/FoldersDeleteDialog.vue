<template lang="pug">
bm-dialog(:open="open" :title="title" icon="delete" size="sm" @close="close")
  .folders-delete(v-if="folder")
    p.main {{ $t(folder.total === 1 ? 'folders.deleteText.one' : 'folders.deleteText.other', { name: folder.path, n: folder.total }) }}
    p.sub(v-if="below.length") {{ subText }}
  template(#actions)
    bm-button(icon="cancel" :label="$t('folders.cancel')" :disabled="busy" @click="close")
    bm-button(icon="delete" :label="$t('folders.delete')" :busy="busy" @click="confirm")
</template>

<script>
import { descendants } from '../lib/tree.js'

export default {
  props: {
    open: { type: Boolean, required: true },
    folder: { type: Object, default: null },
    folders: { type: Array, required: true },
    delimiter: { type: String, required: true }
  },
  emits: ['close', 'deleted'],
  data() {
    return { busy: false }
  },
  computed: {
    title() { return this.folder ? this.$t('folders.deleteTitle', { name: this.folder.name }) : '' },
    below() { return this.folder ? descendants(this.folders, this.folder.path, this.delimiter) : [] },
    belowMessages() { return this.below.reduce((n, f) => n + f.total, 0) },
    // Two whole sentences: the subfolders, then their messages.
    subText() {
      const n = this.below.length, m = this.belowMessages
      return [
        this.$t(n === 1 ? 'folders.deleteSub.one' : 'folders.deleteSub.other', { n }),
        this.$t(m === 1 ? 'folders.deleteSubMessages.one' : 'folders.deleteSubMessages.other', { m })
      ].join(' ')
    }
  },
  methods: {
    close() {
      if (!this.busy) this.$emit('close')
    },
    async confirm() {
      if (this.busy || !this.folder) return
      const folder = this.folder
      this.busy = true
      try {
        await this.$api.folders.remove({ path: folder.path })
        this.$toast(this.$t('folders.deleted', { name: folder.path }), { kind: 'success' })
        this.busy = false
        this.$emit('deleted', folder)
      } catch (e) {
        this.busy = false
        this.$toast(e.code === 'FORBIDDEN' ? this.$t('folders.special') : this.$t.error(e), { kind: 'error' })
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.folders-delete
  color var(--bm-text)

  p
    margin 0 0 0.5rem

  .sub
    color var(--bm-danger)
</style>
