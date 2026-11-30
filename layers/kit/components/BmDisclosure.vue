<template lang="pug">
button.bm-disclosure(
  type="button"
  :aria-expanded="expanded ? 'true' : 'false'"
  :aria-label="title"
  :title="title"
  @click="$emit('toggle', !expanded)"
)
  bm-icon(:name="expanded ? 'collapse' : 'expand'" :size="14")
</template>

<script>
import BmIcon from './BmIcon.vue'

// A tree expander: a bare chevron (right when closed, down when open) in a
// narrow column, not a button. It takes the row's text colour.
export default {
  name: 'BmDisclosure',
  components: { BmIcon },
  props: {
    expanded: { type: Boolean, required: true },
    title: { type: String, required: true }
  },
  emits: ['toggle']
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-disclosure
  display inline-flex
  align-items center
  justify-content center
  flex none
  width 16px
  height 22px
  padding 0
  margin 0
  border 0
  border-radius 3px
  background transparent
  color inherit
  cursor pointer
  opacity 0.75
  &:hover
    opacity 1
  &:focus-visible
    opacity 1
    focus-ring()
</style>
