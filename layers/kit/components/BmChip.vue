<template lang="pug">
span.bm-chip
  span.bm-chip__label(:title="label") {{ label }}
  button.bm-chip__remove(
    v-if="removable"
    type="button"
    :aria-label="title"
    :title="title"
    @click="$emit('remove')"
  )
    bm-icon(name="remove" :size="12")
</template>

<script>
import { kitText } from '../lib/text.js'
import BmIcon from './BmIcon.vue'

// A short text in a small box (the AI pane's context chips). The remove x is
// bare, like BmDisclosure's chevron: no button box, so it stays inside the
// chip's border.
export default {
  name: 'BmChip',
  components: { BmIcon },
  props: {
    label: { type: String, required: true },
    removable: { type: Boolean, default: false },
    removeTitle: { type: String, default: '' }
  },
  emits: ['remove'],
  computed: {
    title() { return this.removeTitle || kitText(this, 'remove', { name: this.label }) }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-chip
  display inline-flex
  align-items center
  gap 0.25rem
  box-sizing border-box
  max-width 100%
  min-width 0
  padding 0.0625rem 0.375rem
  border 1px solid var(--bm-border)
  border-radius 3px
  background var(--bm-surface)
  color var(--bm-text)
  font-size 0.8125rem
  line-height 1.4
  vertical-align middle

.bm-chip__label
  min-width 0
  overflow hidden
  text-overflow ellipsis
  white-space nowrap

.bm-chip__remove
  display inline-flex
  align-items center
  justify-content center
  flex none
  width 14px
  height 14px
  padding 0
  margin 0 -0.125rem 0 0
  border 0
  border-radius 3px
  background transparent
  color inherit
  cursor pointer
  opacity 0.7
  &:hover
    opacity 1
  &:focus-visible
    opacity 1
    focus-ring()
</style>
