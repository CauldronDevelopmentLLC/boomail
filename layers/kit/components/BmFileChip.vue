<template lang="pug">
.bm-file-chip(:class="{ 'bm-file-chip--error': !!error, 'bm-file-chip--busy': uploading }" :aria-busy="uploading ? 'true' : null")
  bm-icon.bm-file-chip__icon(:name="error ? 'error' : 'file'")
  .bm-file-chip__main
    .bm-file-chip__line
      a.bm-file-chip__name(v-if="href" :href="href" :download="name" :title="name") {{ name }}
      span.bm-file-chip__name(v-else :title="name") {{ name }}
      span.bm-file-chip__size {{ sizeText }}
    bm-progress.bm-file-chip__progress(v-if="uploading" :value="progress" :label="kt('uploading', { name })")
    span.bm-file-chip__error(v-if="error" role="alert") {{ error }}
  bm-button(
    v-if="removable"
    icon="remove"
    :title="kt('remove', { name })"
    @click="$emit('remove')"
  )
</template>

<script>
import { kitText } from '../lib/text.js'
import { formatSize } from '../lib/files.js'
import BmButton from './BmButton.vue'
import BmIcon from './BmIcon.vue'
import BmProgress from './BmProgress.vue'

export default {
  name: 'BmFileChip',
  components: { BmButton, BmIcon, BmProgress },
  props: {
    name: { type: String, required: true },
    size: { type: Number, required: true },
    progress: { type: Number, default: null },
    error: { type: String, default: '' },
    href: { type: String, default: '' },
    removable: { type: Boolean, default: true }
  },
  emits: ['remove'],
  computed: {
    uploading() { return this.progress !== null && this.progress !== undefined && !this.error },
    sizeText() { return formatSize(this.size) }
  },
  methods: {
    kt(key, params) { return kitText(this, key, params) }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-file-chip
  display inline-flex
  align-items center
  gap 0.4rem
  box-sizing border-box
  max-width 20rem
  padding 0.2rem 0.2rem 0.2rem 0.5rem
  border 1px solid var(--bm-border)
  border-radius 3px
  background var(--bm-surface)
  color var(--bm-text)
  vertical-align top
.bm-file-chip--error
  border-color var(--bm-error)
.bm-file-chip__icon
  color var(--bm-muted)
.bm-file-chip--error .bm-file-chip__icon
  color var(--bm-error)
.bm-file-chip__main
  display flex
  flex-direction column
  gap 0.2rem
  min-width 0
  flex 1 1 auto
.bm-file-chip__line
  display flex
  align-items baseline
  gap 0.4rem
  min-width 0
.bm-file-chip__name
  overflow hidden
  text-overflow ellipsis
  white-space nowrap
  color var(--bm-text)
a.bm-file-chip__name
  color var(--bm-link)
  &:focus-visible
    focus-ring()
.bm-file-chip__size
  flex none
  color var(--bm-muted)
  font-size 0.85em
  font-variant-numeric tabular-nums
.bm-file-chip__error
  color var(--bm-error)
  font-size 0.85em
</style>
