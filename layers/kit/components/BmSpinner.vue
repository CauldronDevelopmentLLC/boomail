<template lang="pug">
span.bm-spinner(:class="'bm-spinner--' + size" role="status" :aria-label="label || kt('loading')")
  span.bm-spinner__ring(aria-hidden="true")
</template>

<script>
import { kitText } from '../lib/text.js'
export default {
  name: 'BmSpinner',
  props: {
    label: { type: String, default: '' },
    size: { type: String, default: 'md', validator: v => ['sm', 'md', 'lg'].includes(v) }
  },
  methods: {
    kt(key, params) { return kitText(this, key, params) }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-spinner
  display inline-flex
  align-items center
  justify-content center
  line-height 0
.bm-spinner__ring
  box-sizing border-box
  width 1.25rem
  height 1.25rem
  border 2px solid tint('accent', 25%)
  border-top-color var(--bm-accent)
  border-radius 50%
  animation bm-spin 0.8s linear infinite
.bm-spinner--sm .bm-spinner__ring
  width 0.9rem
  height 0.9rem
.bm-spinner--lg .bm-spinner__ring
  width 2.5rem
  height 2.5rem
  border-width 3px
@keyframes bm-spin
  to
    transform rotate(360deg)
@media (prefers-reduced-motion: reduce)
  .bm-spinner__ring
    animation-duration 2.4s
</style>
