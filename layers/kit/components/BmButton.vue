<template lang="pug">
//- A link button (to) is a router link, so middle-click and "open in new
//- tab" work; disabled or busy, it is a disabled button instead.
component.bm-button(
  :is="link ? 'router-link' : 'button'"
  :to="link ? to : null"
  :active-class="link ? 'bm-button--pressed' : null"
  :type="link ? null : type"
  :class="classes"
  :disabled="link ? null : disabled"
  :aria-busy="busy ? 'true' : null"
  :aria-pressed="link || pressed === null ? null : String(pressed)"
  :aria-label="label ? null : (title || null)"
  :title="title || label || null"
  @click="onClick"
)
  bm-spinner(v-if="busy" size="sm" :label="kt('busy')")
  bm-icon(v-else :name="icon" :size="16")
  span.bm-button__label(v-if="label") {{ label }}
</template>

<script>
import { kitText } from '../lib/text.js'
import { isIconName } from '../icons.js'
import BmIcon from './BmIcon.vue'
import BmSpinner from './BmSpinner.vue'

// One look for every button (button-look() in styles/kit.styl). variant
// is still accepted (older call sites pass it) but draws nothing different.
// size sm only lowers the height to 28 px, to line up with sm fields. Inside an element with the class bm-compact-on-phone,
// a phone shows the icon only; the label stays as the accessible name.
export const VARIANTS = Object.freeze(['primary', 'default', 'danger', 'ghost'])
export const SIZES = Object.freeze(['sm', 'md'])

export default {
  name: 'BmButton',
  components: { BmIcon, BmSpinner },
  props: {
    icon: { type: String, required: true, validator: isIconName },
    label: { type: String, default: '' },
    title: { type: String, default: '' },
    variant: { type: String, default: 'default', validator: v => VARIANTS.includes(v) },
    size: { type: String, default: 'md', validator: v => SIZES.includes(v) },
    type: { type: String, default: 'button', validator: v => ['button', 'submit'].includes(v) },
    disabled: { type: Boolean, default: false },
    busy: { type: Boolean, default: false },
    pressed: { type: Boolean, default: null },
    // A route (string or route object): the button is a link to it, and
    // looks pressed while that route is active.
    to: { type: [String, Object], default: null }
  },
  emits: ['click'],
  computed: {
    link() {
      return !!this.to && !this.disabled && !this.busy
    },
    classes() {
      return {
        'bm-button--sm': this.size === 'sm',
        'bm-button--icon-only': !this.label,
        'bm-button--busy': this.busy,
        'bm-button--pressed': this.pressed === true
      }
    }
  },
  mounted() {
    if (!this.label && !this.title && typeof console !== 'undefined') {
      console.warn(`BmButton "${this.icon}": an icon-only button needs a title.`)
    }
  },
  methods: {
    kt(key, params) { return kitText(this, key, params) },
    onClick(e) {
      if (this.disabled || this.busy) {
        e.preventDefault()
        return
      }
      this.$emit('click', e)
    },
    focus() { this.$el.focus() }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-button
  button-look()
// Icon only: a square of the control height.
.bm-button--icon-only
  width $control-h
  padding 0
// sm: 28 px tall, the height of sm fields; nothing else changes.
.bm-button--sm
  height $control-h-sm
.bm-button--sm.bm-button--icon-only
  width $control-h-sm
.bm-button--pressed
  control-pressed()
.bm-button--busy
  cursor progress
// The spinner takes the icon's box, so a busy button keeps its size and
// the controls after it do not move.
.bm-button .bm-spinner
  flex none
  width 16px
  height 16px
// Phones inside .bm-compact-on-phone: icon only, square; the label stays
// in the button for screen readers.
@media (max-width: $phone-max)
  .bm-compact-on-phone .bm-button
    width $control-h
    padding 0
  .bm-compact-on-phone .bm-button--sm
    width $control-h-sm
  .bm-compact-on-phone .bm-button__label
    sr-only()
</style>
