<template lang="pug">
span.bm-tooltip(
  @mouseenter="show"
  @mouseleave="hide"
  @focusin="show"
  @focusout="hide"
  @keydown.esc="onEscape"
)
  slot
  span.bm-tooltip__bubble(v-show="visible" :id="uid" role="tooltip" :class="'bm-tooltip__bubble--' + placement") {{ text }}
</template>

<script>
import { nextId } from '../lib/id.js'

// Shows text on hover and focus of its trigger (the default slot). The
// trigger gets aria-describedby. Escape hides it.
export default {
  name: 'BmTooltip',
  props: {
    text: { type: String, required: true },
    placement: { type: String, default: 'top', validator: v => ['top', 'bottom', 'left', 'right'].includes(v) }
  },
  data() {
    return { uid: nextId('bm-tooltip'), visible: false, timer: null }
  },
  mounted() { this.link() },
  updated() { this.link() },
  beforeUnmount() { clearTimeout(this.timer) },
  methods: {
    trigger() {
      const el = this.$el.firstElementChild
      return el && el.getAttribute('role') !== 'tooltip' ? el : null
    },
    link() {
      const el = this.trigger()
      if (!el) return
      const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean)
      if (!ids.includes(this.uid)) el.setAttribute('aria-describedby', [...ids, this.uid].join(' '))
    },
    show(e) {
      clearTimeout(this.timer)
      // Hover waits a moment; keyboard focus shows at once.
      if (e && e.type === 'mouseenter') this.timer = setTimeout(() => { this.visible = true }, 300)
      else this.visible = true
    },
    hide() {
      clearTimeout(this.timer)
      this.visible = false
    },
    onEscape(e) {
      if (this.visible) {
        e.stopPropagation()
        this.hide()
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.bm-tooltip
  position relative
  display inline-flex
.bm-tooltip__bubble
  position absolute
  z-index 60
  padding 0.25rem 0.5rem
  border-radius 3px
  background var(--bm-text)
  color var(--bm-background)
  font-size 0.85rem
  line-height 1.3
  white-space nowrap
  pointer-events none
.bm-tooltip__bubble--top
  bottom calc(100% + 6px)
  left 50%
  transform translateX(-50%)
.bm-tooltip__bubble--bottom
  top calc(100% + 6px)
  left 50%
  transform translateX(-50%)
.bm-tooltip__bubble--left
  right calc(100% + 6px)
  top 50%
  transform translateY(-50%)
.bm-tooltip__bubble--right
  left calc(100% + 6px)
  top 50%
  transform translateY(-50%)
</style>
