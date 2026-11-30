<template lang="pug">
kit-field.bm-select(:label="label" :hide-label="hideLabel" :hint="hint" :error="error" :disabled="disabled" :for-id="inputId" :size="size" :label-position="labelPosition")
  .bm-select__box(:class="{ 'bm-select__box--icon': !!icon, 'bm-select__box--sm': size === 'sm', 'bm-select__box--small-text': smallText }")
    bm-icon.bm-select__icon(v-if="icon" :name="icon")
    select.bm-select__control(
      ref="input"
      :id="inputId"
      :name="name || null"
      :disabled="disabled"
      :aria-invalid="error ? 'true' : null"
      :aria-describedby="describedBy"
      @change="onChange"
    )
      option(
        v-for="(o, i) in options"
        :key="String(o.value)"
        :value="i"
        :disabled="o.disabled"
        :selected="i === selectedIndex"
      ) {{ o.label }}
    bm-icon.bm-select__chevron(name="menu")
</template>

<script>
import { isIconName } from '../icons.js'
import { describedBy } from '../lib/field.js'
import { nextId } from '../lib/id.js'
import KitField from '../lib/KitField.vue'
import BmIcon from './BmIcon.vue'

export default {
  name: 'BmSelect',
  components: { KitField, BmIcon },
  props: {
    modelValue: { type: [String, Number], default: null },
    label: { type: String, required: true },
    hideLabel: { type: Boolean, default: false },
    hint: { type: String, default: '' },
    error: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    id: { type: String, default: '' },
    name: { type: String, default: '' },
    size: { type: String, default: 'md', validator: v => ['sm', 'md'].includes(v) },
    labelPosition: { type: String, default: 'top', validator: v => ['top', 'side'].includes(v) },
    options: { type: Array, required: true },
    icon: { type: String, validator: v => !v || isIconName(v) },
    // Smaller text in the same height (toolbar folder pickers).
    smallText: { type: Boolean, default: false }
  },
  emits: ['update:modelValue'],
  data() {
    return { uid: nextId('bm-select') }
  },
  computed: {
    inputId() { return this.id || this.uid },
    describedBy() { return describedBy(this.inputId, this.hint, this.error) },
    selectedIndex() { return this.options.findIndex(o => o.value === this.modelValue) }
  },
  watch: {
    selectedIndex() { this.$nextTick(this.sync) }
  },
  mounted() { this.sync() },
  methods: {
    // Option values are indexes, so numbers and strings both round-trip.
    onChange(e) {
      const o = this.options[e.target.selectedIndex]
      if (o) this.$emit('update:modelValue', o.value)
      this.$nextTick(this.sync)
    },
    sync() { if (this.$refs.input) this.$refs.input.selectedIndex = this.selectedIndex },
    focus() { this.$refs.input.focus() }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-select__box
  position relative
  display flex
  align-items center
.bm-select__icon
  position absolute
  left 0.5rem
  color var(--bm-muted)
  pointer-events none
.bm-select__chevron
  position absolute
  right 0.5rem
  color var(--bm-muted)
  pointer-events none
.bm-select__control
  field-box()
  control-height()
  padding-top 0
  padding-bottom 0
  padding-right 1.9rem
  appearance none
  cursor pointer
  &:focus-visible
    focus-ring()
  &:disabled
    opacity 0.6
    cursor not-allowed
  &[aria-invalid="true"]
    border-color var(--bm-error)
  option
    background var(--bm-surface)
    color var(--bm-text)
.bm-select__box--sm .bm-select__control
  field-box-sm()
  control-height('sm')
  padding-top 0
  padding-bottom 0
  padding-right 1.9rem
.bm-select__box--icon .bm-select__control
  padding-left 1.9rem
// Smaller text, same height: the control and its options.
.bm-select__box--small-text .bm-select__control
  font-size 0.875rem
  option
    font-size 0.875rem
</style>
