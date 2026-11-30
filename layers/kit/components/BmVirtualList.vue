<template lang="pug">
.bm-virtual-list(
  ref="viewport"
  role="listbox"
  aria-multiselectable="true"
  :aria-label="label"
  :aria-activedescendant="focused && cursorRendered ? rowId(cursor) : null"
  tabindex="0"
  :class="{ 'bm-virtual-list--focused': focused && keyboard }"
  @scroll.passive="onScroll"
  @keydown="onKey"
  @focus="onFocus"
  @blur="focused = false"
  @mousedown="pointer = true; keyboard = false"
  @mouseup="pointer = false"
)
  .bm-virtual-list__empty(v-if="!items.length")
    slot(name="empty")
  .bm-virtual-list__spacer(v-else :style="{ height: items.length * itemHeight + 'px' }")
    .bm-virtual-list__row(
      v-for="row in rows"
      :key="row.key"
      :id="rowId(row.index)"
      role="option"
      :aria-selected="row.selected ? 'true' : 'false'"
      :aria-posinset="row.index + 1"
      :aria-setsize="items.length"
      :class="{ 'bm-virtual-list__row--selected': row.selected, 'bm-virtual-list__row--active': row.active, 'bm-virtual-list__row--cursor': row.index === cursor, 'bm-virtual-list__row--alt': row.index % 2 === 1 }"
      :style="{ top: row.index * itemHeight + 'px', height: itemHeight + 'px' }"
      @mousedown="onMouseDown($event)"
      @click="onClick(row.index, $event)"
      @dblclick="onDblClick(row.index, $event)"
    )
      slot(:item="row.item" :index="row.index" :selected="row.selected" :active="row.active")
</template>

<script>
// Fixed-height rows; only the rows in view (plus overscan) are in the DOM.
// Mouse: click selects, double click opens, Ctrl or Cmd click toggles,
// Shift click selects a range. Keys: Up, Down, Page Up, Page Down, Home, End move and
// select; Shift extends; Ctrl or Cmd moves without selecting; Space toggles;
// Ctrl+A selects all; Enter opens.
let lists = 0

export default {
  name: 'BmVirtualList',
  props: {
    items: { type: Array, required: true },
    itemKey: { type: String, default: 'id' },
    itemHeight: { type: Number, required: true },
    selected: { type: Array, default: () => [] },
    active: { type: [String, Number], default: null },
    overscan: { type: Number, default: 10 },
    label: { type: String, required: true }
  },
  emits: ['update:selected', 'open', 'reachEnd'],
  data() {
    return { uid: `bm-vlist-${++lists}`, scrollTop: 0, viewportHeight: 0, cursor: 0, anchor: 0, focused: false, keyboard: false, pointer: false, endFor: -1 }
  },
  computed: {
    selectedSet() { return new Set(this.selected) },
    range() {
      const h = this.itemHeight
      const vh = this.viewportHeight || 600
      const start = Math.max(0, Math.floor(this.scrollTop / h) - this.overscan)
      const end = Math.min(this.items.length, Math.ceil((this.scrollTop + vh) / h) + this.overscan)
      return { start, end }
    },
    rows() {
      const out = []
      for (let i = this.range.start; i < this.range.end; i++) {
        const item = this.items[i]
        const key = this.keyOf(item)
        out.push({ index: i, item, key, selected: this.selectedSet.has(key), active: this.active !== null && key === this.active })
      }
      return out
    },
    cursorRendered() { return this.cursor >= this.range.start && this.cursor < this.range.end },
    pageSize() { return Math.max(1, Math.floor((this.viewportHeight || 600) / this.itemHeight) - 1) }
  },
  watch: {
    items() {
      const n = this.items.length
      const a = this.indexOfKey(this.active)
      if (a >= 0) this.cursor = a
      else if (this.cursor >= n) this.cursor = Math.max(0, n - 1)
      if (this.anchor >= n) this.anchor = this.cursor
      this.$nextTick(this.checkEnd)
    },
    active(key) {
      const i = this.indexOfKey(key)
      if (i >= 0) {
        this.cursor = this.anchor = i
        this.ensureVisible(i)
      }
    }
  },
  mounted() {
    const el = this.$refs.viewport
    this.viewportHeight = el.clientHeight
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => { this.viewportHeight = el.clientHeight })
      this.observer.observe(el)
    }
    const a = this.indexOfKey(this.active)
    const s = this.selected.length ? this.indexOfKey(this.selected[0]) : -1
    this.cursor = this.anchor = a >= 0 ? a : Math.max(0, s)
    if (a >= 0) this.ensureVisible(a)
    this.checkEnd()
  },
  beforeUnmount() {
    if (this.observer) this.observer.disconnect()
  },
  methods: {
    keyOf(item) { return item && typeof item === 'object' ? item[this.itemKey] : item },
    indexOfKey(key) {
      if (key === null || key === undefined) return -1
      return this.items.findIndex(it => this.keyOf(it) === key)
    },
    rowId(i) { return `${this.uid}-row-${i}` },
    onScroll(e) {
      this.scrollTop = e.target.scrollTop
      this.checkEnd()
    },
    // reachEnd fires once per list length when the last row comes into range.
    checkEnd() {
      const n = this.items.length
      if (n && this.range.end >= n && this.endFor !== n) {
        this.endFor = n
        this.$emit('reachEnd')
      }
    },
    ensureVisible(i) {
      const el = this.$refs.viewport
      if (!el || i < 0) return
      const h = this.itemHeight
      const vh = this.viewportHeight || el.clientHeight || 0
      const top = i * h
      let next = this.scrollTop
      if (top < next) next = top
      else if (vh && top + h > next + vh) next = top + h - vh
      else if (!vh) next = top
      if (next !== this.scrollTop) {
        el.scrollTop = next
        this.scrollTop = next
        this.checkEnd()
      }
    },
    scrollToKey(key) {
      this.ensureVisible(this.indexOfKey(key))
    },
    keysBetween(a, b) {
      const [lo, hi] = a < b ? [a, b] : [b, a]
      return this.items.slice(lo, hi + 1).map(this.keyOf)
    },
    select(keys) { this.$emit('update:selected', keys) },
    toggle(i) {
      const key = this.keyOf(this.items[i])
      this.select(this.selectedSet.has(key) ? this.selected.filter(k => k !== key) : [...this.selected, key])
    },
    onMouseDown(e) {
      // Shift click selects a range; keep the browser from selecting text.
      if (e.shiftKey) e.preventDefault()
    },
    onClick(i, e) {
      const key = this.keyOf(this.items[i])
      if (e.shiftKey) {
        this.cursor = i
        this.select(this.keysBetween(this.anchor, i))
      } else if (e.ctrlKey || e.metaKey) {
        this.cursor = this.anchor = i
        this.toggle(i)
      } else {
        this.cursor = this.anchor = i
        this.select([key])
      }
      this.$refs.viewport.focus({ preventScroll: true })
    },
    onDblClick(i, e) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) return
      this.$emit('open', this.keyOf(this.items[i]))
    },
    // Show the cursor ring for keyboard focus only (Tab in, or any key),
    // never after a mouse click.
    onFocus() {
      this.focused = true
      this.keyboard = !this.pointer
    },
    onKey(e) {
      this.keyboard = true
      const n = this.items.length
      if (!n) return
      const mod = e.ctrlKey || e.metaKey
      let to
      switch (e.key) {
        case 'ArrowDown': to = this.cursor + 1; break
        case 'ArrowUp': to = this.cursor - 1; break
        case 'PageDown': to = this.cursor + this.pageSize; break
        case 'PageUp': to = this.cursor - this.pageSize; break
        case 'Home': to = 0; break
        case 'End': to = n - 1; break
        case 'Enter':
          e.preventDefault()
          this.$emit('open', this.keyOf(this.items[this.cursor]))
          return
        case ' ':
          e.preventDefault()
          if (e.shiftKey) this.select(this.keysBetween(this.anchor, this.cursor))
          else {
            this.anchor = this.cursor
            this.toggle(this.cursor)
          }
          return
        case 'a':
        case 'A':
          if (!mod) return
          e.preventDefault()
          this.select(this.items.map(this.keyOf))
          return
        default:
          return
      }
      e.preventDefault()
      to = Math.min(n - 1, Math.max(0, to))
      this.cursor = to
      if (e.shiftKey) {
        this.select(this.keysBetween(this.anchor, to))
      } else if (!mod) {
        this.anchor = to
        this.select([this.keyOf(this.items[to])])
      }
      this.ensureVisible(to)
    }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-virtual-list
  position relative
  height 100%
  overflow-y auto
  overflow-x hidden
  background var(--bm-background)
  color var(--bm-text)
  &:focus
    outline none
  &:focus-visible
    focus-ring()
.bm-virtual-list__spacer
  position relative
.bm-virtual-list__row
  position absolute
  left 0
  right 0
  box-sizing border-box
  overflow hidden
  cursor default
.bm-virtual-list__row--alt
  background var(--bm-alt-row)
.bm-virtual-list__row--selected
  background selected-bg('var(--bm-background)')
.bm-virtual-list__row--active
  background var(--bm-accent)
  color var(--bm-on-accent)
// The keyboard cursor; shown only after keyboard use, never after a click.
.bm-virtual-list--focused .bm-virtual-list__row--cursor
  focus-ring()
</style>
