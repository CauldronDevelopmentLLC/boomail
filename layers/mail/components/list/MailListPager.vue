<template lang="pug">
.list-pager
  span.range(:title="range") {{ range }}
  bm-select.size(
    :model-value="size"
    :label="$t('mail.list.pageSize')"
    hide-label
    :options="sizeOptions"
    @update:model-value="$emit('size', Number($event))"
  )
  nav.pages(v-if="pages > 1" :aria-label="$t('mail.list.pages')")
    bm-button(
      icon="previous"
      :title="$t('mail.list.tip.previous')"
      :label="narrow ? '' : $t('mail.list.previous')"
      :disabled="page <= 1"
      @click="$emit('page', page - 1)"
    )
    template(v-for="(n, i) in numbers" :key="n === 'gap' ? 'gap' + i : n")
      span.gap(v-if="n === 'gap'" aria-hidden="true") ...
      span.page.current(v-else-if="n === page" aria-current="page" :title="$t('mail.list.pageN', { n })") {{ n }}
      a.page(v-else href="#" :title="$t('mail.list.pageN', { n })" @click.prevent="$emit('page', n)") {{ n }}
    bm-button(
      icon="next"
      :title="$t('mail.list.tip.next')"
      :label="narrow ? '' : $t('mail.list.next')"
      :disabled="page >= pages"
      @click="$emit('page', page + 1)"
    )
</template>

<script>
import { sidebar } from '#layers/core/stores/sidebar.js'
import { PAGE_SIZES, pageWindow } from '../../lib/list/format.js'

// "1–200 of 4,120", page size, and Previous, the page numbers and Next
// ("1 2 3 ... 48 49 [50] 51 52 ... 176 177 178"); the numbers and the
// buttons are hidden when everything fits on one page. On a phone (core's
// narrow-window flag) the whole bar is one line: Previous and Next are
// icons (their tooltip is the name) and the numbers are the first page,
// the current one and its neighbours, and the last ("1 ... 49 [50] 51 ... 178");
// the page size select is left out.
export const PHONE_WINDOW = Object.freeze({ edge: 1, around: 1 })

export default {
  name: 'MailListPager',
  props: {
    page: { type: Number, required: true },
    size: { type: Number, required: true },
    total: { type: Number, required: true }
  },
  emits: ['page', 'size'],
  computed: {
    narrow() {
      return sidebar.narrow
    },
    pages() {
      return Math.max(1, Math.ceil(this.total / this.size))
    },
    numbers() {
      return this.narrow ? pageWindow(this.page, this.pages, PHONE_WINDOW) : pageWindow(this.page, this.pages)
    },
    range() {
      if (!this.total) return this.$t('mail.list.range', { first: 0, last: 0, total: 0 })
      const first = (this.page - 1) * this.size + 1
      const last = Math.min(this.total, this.page * this.size)
      const n = v => v.toLocaleString(this.$t.tag || 'en-US')
      return this.$t('mail.list.range', { first: n(first), last: n(last), total: n(this.total) })
    },
    sizeOptions() {
      const sizes = PAGE_SIZES.includes(this.size) ? PAGE_SIZES : [...PAGE_SIZES, this.size].sort((a, b) => a - b)
      return sizes.map(v => ({ value: v, label: String(v) }))
    }
  }
}
</script>

<style lang="stylus" scoped>
.list-pager
  display flex
  flex-wrap wrap
  align-items center
  gap 8px
  padding 4px 8px
  border-top 1px solid var(--bm-border)
  background var(--bm-list-header)
  color var(--bm-text)

.range
  margin-right auto
  font-variant-numeric tabular-nums
  color var(--bm-muted)

.size
  width 7em

.pages
  display flex
  flex-wrap wrap
  align-items center
  gap 2px 4px

.page, .gap
  box-sizing border-box
  min-width 1.6em
  padding 0 4px
  line-height calc(2rem - 2px)
  border 1px solid transparent
  text-align center
  font-variant-numeric tabular-nums

a.page
  color var(--bm-link)
  border-radius 3px
  &:hover
    text-decoration underline
  &:focus-visible
    outline 2px solid var(--bm-focus)
    outline-offset -2px

// The current page looks like a pressed kit button (the same tint, border
// and radius as a pressed toggle); the other numbers are links.
.page.current
  color var(--bm-text)
  background unquote('color-mix(in srgb, var(--bm-focus) 20%, var(--bm-surface))')
  border-color var(--bm-focus)
  border-radius 3px

.gap
  color var(--bm-muted)

// Phones: one line. The page size select goes (Options has it); if the
// line is still too long the range gives way (it ends in "..." and keeps its
// full text as tooltip).
@media (max-width: 699.98px)
  .list-pager
    flex-wrap nowrap
    gap 4px
    padding 4px
    font-size 0.9em
  .range
    flex 0 1 auto
    min-width 0
    overflow hidden
    text-overflow ellipsis
    white-space nowrap
  // The page size is in Options (Messages per page) on a phone.
  .size
    display none
  .pages
    flex none
    flex-wrap nowrap
    gap 1px
  .page, .gap
    min-width 1.2em
    padding 0 1px
  .gap
    min-width 0.8em
</style>
