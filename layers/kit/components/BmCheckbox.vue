<template lang="pug">
.bm-checkbox(:class="{ 'bm-checkbox--disabled': disabled }")
  label.bm-checkbox__row(:for="uid")
    input.bm-checkbox__control(
      ref="input"
      :id="uid"
      type="checkbox"
      :checked="modelValue"
      :disabled="disabled"
      :aria-describedby="hint ? uid + '-hint' : null"
      @change="$emit('update:modelValue', $event.target.checked)"
    )
    span.bm-checkbox__label {{ label }}
  p.bm-checkbox__hint(v-if="hint" :id="uid + '-hint'") {{ hint }}
</template>

<script>
import { nextId } from '../lib/id.js'

export default {
  name: 'BmCheckbox',
  props: {
    modelValue: { type: Boolean, default: false },
    label: { type: String, required: true },
    hint: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    indeterminate: { type: Boolean, default: false }
  },
  emits: ['update:modelValue'],
  data() {
    return { uid: nextId('bm-checkbox') }
  },
  watch: {
    indeterminate() { this.sync() },
    modelValue() { this.$nextTick(this.sync) }
  },
  mounted() { this.sync() },
  methods: {
    sync() { if (this.$refs.input) this.$refs.input.indeterminate = this.indeterminate },
    focus() { this.$refs.input.focus() }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

// The row is as tall as the other controls, so it lines up in a toolbar.
.bm-checkbox__row
  display inline-flex
  align-items center
  control-height()
  gap 0.45rem
  color var(--bm-text)
  cursor pointer
.bm-checkbox__control
  width 1rem
  height 1rem
  margin 0
  accent-color var(--bm-accent)
  cursor pointer
  &:focus-visible
    focus-ring-outside()
.bm-checkbox__hint
  margin 0.2rem 0 0 1.45rem
  color var(--bm-muted)
  font-size 0.85em
.bm-checkbox--disabled
  opacity 0.6
  .bm-checkbox__row, .bm-checkbox__control
    cursor not-allowed
</style>
