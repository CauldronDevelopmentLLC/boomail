<template lang="pug">
button.bm-sort-header(
  type="button"
  :class="{ 'bm-sort-header--sorted': !!direction, 'bm-sort-header--end': align === 'end' }"
  :data-sorted="direction || null"
  :title="title"
  @click="$emit('sort')"
)
  span.bm-sort-header__label {{ label }}
  bm-icon(v-if="direction" :name="direction === 'asc' ? 'moveUp' : 'moveDown'" :size="14")
</template>

<script>
import BmIcon from './BmIcon.vue'

// A table column header that sorts: the header text, with an arrow beside
// it on the sorted column (up ascending, down descending). No side
// padding: the header text starts where its column's text starts; with
// align end (a right-aligned column) the arrow goes before the label, so
// the label ends where the column's text ends. Not a button
// look: no border or background, the header's text colour, an underline on
// hover and the focus ring inside the cell.
export default {
  name: 'BmSortHeader',
  components: { BmIcon },
  props: {
    label: { type: String, required: true },
    direction: { type: String, default: null, validator: v => v === null || ['asc', 'desc'].includes(v) },
    title: { type: String, required: true },
    align: { type: String, default: 'start', validator: v => ['start', 'end'].includes(v) }
  },
  emits: ['sort']
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-sort-header
  display inline-flex
  align-items center
  gap 0.25rem
  max-width 100%
  min-width 0
  padding 0.15rem 0
  margin 0
  border 0
  border-radius 3px
  background transparent
  color inherit
  font inherit
  text-align inherit
  cursor pointer
  &:hover .bm-sort-header__label
    text-decoration underline
  &:focus
    outline none
  &:focus-visible
    focus-ring()
.bm-sort-header__label
  overflow hidden
  text-overflow ellipsis
  white-space nowrap
.bm-sort-header--end
  flex-direction row-reverse
.bm-sort-header--sorted
  font-weight 700
.bm-sort-header .bm-icon
  flex none
</style>
