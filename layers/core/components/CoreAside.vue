<template lang="pug">
aside.core-aside(
  :id="asideId"
  :class="`core-aside--${mode}`"
  :style="{ '--bm-aside-width': width + 'px' }"
  :aria-label="$t(entry.label)"
)
  //- The splitter on the pane's left edge: drag it, or focus it and use the
  //- arrow keys (Left widens the pane), Shift for bigger steps, Home and End.
  .core-aside__sep(
    v-if="mode === 'side'"
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    :class="{ 'core-aside__sep--active': dragging }"
    :aria-label="$t('core.resizeAssistant')"
    :title="$t('core.resizeAssistant')"
    :aria-valuenow="width"
    :aria-valuemin="min"
    :aria-valuemax="maxWidth()"
    @pointerdown="startDrag"
    @keydown="onKey"
  )
  .core-aside__body
    component(:is="entry.component" :key="entry.id" @collapse="collapse")
</template>

<script>
// The right-hand pane (registerAside, shared/registries.js), the mirror of
// the folder pane in CoreTwoPane. Only layouts/default.vue uses it, and only
// when an aside is registered and enabled and $session.ai.enabled.
//
// mode (stores/aside.js): side (right of the page, resizable), hidden
// (collapsed), sheet (narrow portrait window: a bottom sheet over the
// page), drawer (narrow landscape: a right drawer over the page) or closed
// (narrow, shut). The entry's component stays mounted in every mode, so a
// running chat keeps streaming while the pane is hidden; only CSS changes.
//
// The width is prefs layout.assistantWidth (default ASSISTANT_WIDTH). A
// resize shows at once and is saved 400 ms after the last change, and at
// the latest when the pane goes away. The drawer takes the same width, at
// most 85% of the window.
import { ASSISTANT_WIDTH } from '#shared/prefs/layout.js'
import { aside } from '../stores/aside.js'

export const ASIDE_ID = 'bm-aside'
export const SAVE_DELAY = 400
export const MIN_WIDTH = 240
export const MAX_WIDTH = 1000
// The page keeps at least this much beside the pane.
const PAGE_MIN = 320
const STEP = 16
const BIG_STEP = 64

export default {
  props: {
    entry: { type: Object, required: true },
    mode: { type: String, default: 'side', validator: v => ['side', 'hidden', 'sheet', 'drawer', 'closed'].includes(v) }
  },
  data() {
    return { local: null, timer: null, dragging: false, startX: 0, startW: 0 }
  },
  computed: {
    asideId() { return ASIDE_ID },
    min() { return MIN_WIDTH },
    stored() { return this.$prefs.get('layout').assistantWidth ?? ASSISTANT_WIDTH },
    width() { return this.local ?? this.stored }
  },
  beforeUnmount() {
    this.stopListening()
    if (this.timer) this.save()
  },
  methods: {
    // The entry's component emitted collapse (its Collapse button): hide
    // the pane as the top bar toggle does, then put focus on that toggle,
    // so it does not stay in the hidden pane.
    async collapse() {
      aside.hide()
      await this.$nextTick()
      if (typeof document === 'undefined') return
      const toggle = document.querySelector(`[aria-controls="${ASIDE_ID}"]`)
      const target = toggle?.matches?.('a, button, [tabindex]') ? toggle : toggle?.querySelector?.('a, button, [tabindex]') || toggle
      target?.focus?.()
    },
    // The widest the pane may be: MAX_WIDTH, and the page keeps PAGE_MIN.
    maxWidth() {
      const total = this.$el?.parentElement?.clientWidth || 0
      return total ? Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, total - PAGE_MIN)) : MAX_WIDTH
    },
    clamp(w) {
      return Math.round(Math.min(this.maxWidth(), Math.max(MIN_WIDTH, w)))
    },
    // Shows w at once and saves it a little later.
    resize(w) {
      const next = this.clamp(w)
      if (next === this.width) return
      this.local = next
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.save(), SAVE_DELAY)
    },
    onKey(e) {
      const step = e.shiftKey ? BIG_STEP : STEP
      let w
      if (e.key === 'ArrowLeft') w = this.width + step
      else if (e.key === 'ArrowRight') w = this.width - step
      else if (e.key === 'Home') w = MIN_WIDTH
      else if (e.key === 'End') w = this.maxWidth()
      else return
      e.preventDefault()
      this.resize(w)
    },
    startDrag(e) {
      if (e.button !== undefined && e.button !== 0) return
      e.preventDefault()
      this.dragging = true
      this.startX = e.clientX
      this.startW = this.width
      e.target?.focus?.()
      window.addEventListener('pointermove', this.onMove)
      window.addEventListener('pointerup', this.onUp)
      window.addEventListener('pointercancel', this.onUp)
    },
    onMove(e) {
      if (!this.dragging) return
      // The splitter is on the left edge: moving left widens the pane.
      const next = this.clamp(this.startW - (e.clientX - this.startX))
      if (next !== this.width) this.local = next
    },
    onUp() {
      this.stopListening()
      this.dragging = false
      if (this.local !== null && this.local !== this.stored) {
        clearTimeout(this.timer)
        this.timer = setTimeout(() => this.save(), SAVE_DELAY)
      }
    },
    stopListening() {
      if (typeof window === 'undefined') return
      window.removeEventListener('pointermove', this.onMove)
      window.removeEventListener('pointerup', this.onUp)
      window.removeEventListener('pointercancel', this.onUp)
    },
    async save() {
      clearTimeout(this.timer)
      this.timer = null
      const w = this.local
      if (w === null || w === this.stored) {
        this.local = null
        return
      }
      try {
        await this.$prefs.set('layout', { ...this.$prefs.get('layout'), assistantWidth: w })
        if (this.local === w) this.local = null
      } catch (err) {
        this.$toast(this.$t.error(err), { kind: 'error' })
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.core-aside
  display flex
  min-width 0
  min-height 0
  background var(--bm-background)
  color var(--bm-text)

.core-aside__body
  flex 1 1 auto
  min-width 0
  min-height 0
  overflow auto

// Beside the page, from the splitter to the right edge.
.core-aside--side
  flex 0 0 var(--bm-aside-width)
  width var(--bm-aside-width)
  height 100%

.core-aside--hidden, .core-aside--closed
  display none

// Narrow landscape: over the page from the right, as wide as beside the
// page, at most 85% of the window.
.core-aside--drawer
  position absolute
  top 0
  bottom 0
  right 0
  z-index 30
  width unquote('min(var(--bm-aside-width), 85%)')
  border-left 1px solid var(--bm-border)
  box-shadow 0 0 24px var(--bm-shadow)

// Narrow portrait: a bottom sheet over the lower part of the page.
.core-aside--sheet
  position absolute
  left 0
  right 0
  bottom 0
  z-index 30
  height 60%
  border-top 1px solid var(--bm-border)
  border-radius 12px 12px 0 0
  overflow hidden
  box-shadow 0 0 24px var(--bm-shadow)

// One solid 3px bar, like the kit's split pane.
.core-aside__sep
  flex 0 0 3px
  background var(--bm-border)
  cursor col-resize
  touch-action none
  &:hover, &:focus-visible
    outline none
    background var(--bm-focus)
.core-aside__sep--active
  background var(--bm-focus)

@media print
  .core-aside
    display none
</style>
