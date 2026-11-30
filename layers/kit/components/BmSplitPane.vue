<template lang="pug">
.bm-split-pane(ref="root" :class="{ 'bm-split-pane--dragging': dragging !== null }")
  .bm-split-pane__pane(:style="paneStyle(0)")
    slot(name="pane1")
  .bm-split-pane__sep(v-bind="sepAttrs(0)" @pointerdown="startDrag(0, $event)" @keydown="onKey(0, $event)")
  .bm-split-pane__pane(:style="paneStyle(1)")
    slot(name="pane2")
  template(v-if="widths.length > 1")
    .bm-split-pane__sep(v-bind="sepAttrs(1)" @pointerdown="startDrag(1, $event)" @keydown="onKey(1, $event)")
    .bm-split-pane__pane(:style="paneStyle(2)")
      slot(name="pane3")
</template>

<script>
import { kitText } from '../lib/text.js'
const STEP = 16
const BIG_STEP = 64
const SEP = 3

// Panes side by side. sizes holds the width in px of every pane but the
// last, which takes the rest. Drag a divider, or focus it and use the arrow
// keys (Shift for bigger steps), Home and End. update:sizes fires when a drag
// ends and after each key.
export default {
  name: 'BmSplitPane',
  props: {
    sizes: { type: Array, required: true },
    min: { type: Number, default: 120 },
    label: { type: String, default: '' }
  },
  emits: ['update:sizes'],
  data() {
    return { widths: [...this.sizes], dragging: null, startX: 0, startW: 0 }
  },
  watch: {
    sizes(v) { if (this.dragging === null) this.widths = [...v] }
  },
  beforeUnmount() { this.stopListening() },
  methods: {
    kt(key, params) { return kitText(this, key, params) },
    paneStyle(i) {
      if (i < this.widths.length) return { flex: `0 0 ${this.widths[i]}px`, width: `${this.widths[i]}px` }
      return { flex: '1 1 0', minWidth: `${this.min}px` }
    },
    // Largest width for pane i that leaves every other pane at least min.
    maxFor(i) {
      const total = this.$refs.root?.clientWidth || 0
      if (!total) return Infinity
      const others = this.widths.reduce((sum, w, k) => (k === i ? sum : sum + w), 0)
      return Math.max(this.min, total - others - this.min - SEP * this.widths.length)
    },
    clamp(i, w) {
      return Math.round(Math.min(this.maxFor(i), Math.max(this.min, w)))
    },
    sepAttrs(i) {
      const max = this.maxFor(i)
      return {
        class: { 'bm-split-pane__sep--active': this.dragging === i },
        role: 'separator',
        tabindex: 0,
        'aria-orientation': 'vertical',
        'aria-label': this.label || this.kt('resize'),
        title: this.label || this.kt('resize'),
        'aria-valuenow': this.widths[i],
        'aria-valuemin': this.min,
        'aria-valuemax': Number.isFinite(max) ? max : null
      }
    },
    set(i, w) {
      const next = this.clamp(i, w)
      if (next === this.widths[i]) return false
      this.widths.splice(i, 1, next)
      return true
    },
    emitSizes() { this.$emit('update:sizes', [...this.widths]) },
    startDrag(i, e) {
      if (e.button !== undefined && e.button !== 0) return
      e.preventDefault()
      this.dragging = i
      this.startX = e.clientX
      this.startW = this.widths[i]
      e.target.focus?.()
      window.addEventListener('pointermove', this.onMove)
      window.addEventListener('pointerup', this.onUp)
      window.addEventListener('pointercancel', this.onUp)
    },
    onMove(e) {
      if (this.dragging === null) return
      this.set(this.dragging, this.startW + (e.clientX - this.startX))
    },
    onUp() {
      const i = this.dragging
      this.stopListening()
      this.dragging = null
      if (i !== null && this.widths[i] !== this.startW) this.emitSizes()
    },
    stopListening() {
      window.removeEventListener('pointermove', this.onMove)
      window.removeEventListener('pointerup', this.onUp)
      window.removeEventListener('pointercancel', this.onUp)
    },
    onKey(i, e) {
      const step = e.shiftKey ? BIG_STEP : STEP
      let w
      if (e.key === 'ArrowLeft') w = this.widths[i] - step
      else if (e.key === 'ArrowRight') w = this.widths[i] + step
      else if (e.key === 'Home') w = this.min
      else if (e.key === 'End') w = this.maxFor(i)
      else return
      e.preventDefault()
      if (Number.isFinite(w) && this.set(i, w)) this.emitSizes()
    }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-split-pane
  display flex
  width 100%
  height 100%
  min-height 0
  overflow hidden
.bm-split-pane--dragging
  cursor col-resize
  user-select none
.bm-split-pane__pane
  min-width 0
  min-height 0
  overflow auto
.bm-split-pane__sep
  // One solid 3px bar, filled edge to edge, so no gap shows beside it.
  flex 0 0 3px
  background var(--bm-border)
  cursor col-resize
  touch-action none
  &:hover
    background tint('focus', 60%, 'var(--bm-border)')
  &:focus-visible
    outline none
    background var(--bm-focus)
.bm-split-pane__sep--active
  background var(--bm-focus)
</style>
