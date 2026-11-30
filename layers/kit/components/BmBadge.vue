<template lang="pug">
span.bm-badge(v-if="visible" :class="'bm-badge--' + kind")
  span(:aria-hidden="label ? 'true' : null") {{ text }}
  span.bm-badge__label(v-if="label") {{ label }}
</template>

<script>
export default {
  name: 'BmBadge',
  props: {
    count: { type: Number, required: true },
    max: { type: Number, default: 99999 },
    kind: { type: String, default: 'default', validator: v => ['default', 'accent'].includes(v) },
    label: { type: String, default: '' },
    showZero: { type: Boolean, default: false }
  },
  computed: {
    visible() { return this.count > 0 || (this.showZero && this.count === 0) },
    text() { return this.count > this.max ? `${this.max}+` : String(this.count) }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-badge
  position relative
  display inline-block
  box-sizing border-box
  min-width 1.4em
  padding 0 0.4em
  border-radius 3px
  background tint('folderText', 15%)
  color inherit
  font-size 0.8em
  font-weight 600
  line-height 1.4
  text-align center
  font-variant-numeric tabular-nums
.bm-badge--accent
  background var(--bm-accent)
  color var(--bm-on-accent)
.bm-badge__label
  sr-only()
</style>
