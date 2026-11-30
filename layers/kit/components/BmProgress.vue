<template lang="pug">
.bm-progress(
  role="progressbar"
  :aria-label="label"
  aria-valuemin="0"
  aria-valuemax="100"
  :aria-valuenow="indeterminate ? null : clamped"
  :aria-valuetext="indeterminate ? null : clamped + '%'"
  :class="{ 'bm-progress--indeterminate': indeterminate, 'bm-progress--warning': tone === 'warning' }"
)
  .bm-progress__bar(:style="indeterminate ? null : { width: clamped + '%' }")
</template>

<script>
export default {
  name: 'BmProgress',
  props: {
    value: { type: Number, default: null },
    label: { type: String, required: true },
    tone: { type: String, default: 'normal', validator: v => ['normal', 'warning'].includes(v) }
  },
  computed: {
    indeterminate() { return this.value === null || this.value === undefined || Number.isNaN(this.value) },
    clamped() { return Math.round(Math.min(100, Math.max(0, this.value))) }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-progress
  position relative
  height 0.4rem
  min-width 3rem
  overflow hidden
  border-radius 3px
  background tint('accent', 18%)
.bm-progress__bar
  height 100%
  background var(--bm-accent)
  transition width 0.2s ease, background-color 0.2s ease
.bm-progress--warning
  background tint('error', 18%)
  .bm-progress__bar
    background var(--bm-error)
.bm-progress--indeterminate .bm-progress__bar
  width 35%
  animation bm-progress-slide 1.2s ease-in-out infinite
@keyframes bm-progress-slide
  from
    transform translateX(-100%)
  to
    transform translateX(300%)
@media (prefers-reduced-motion: reduce)
  .bm-progress__bar
    transition none
  .bm-progress--indeterminate .bm-progress__bar
    animation-duration 3.6s
</style>
