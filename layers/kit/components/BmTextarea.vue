<template lang="pug">
kit-field.bm-textarea(:label="label" :hide-label="hideLabel" :hint="hint" :error="error" :disabled="disabled" :for-id="inputId" :size="size" :label-position="labelPosition")
  textarea.bm-textarea__control(
    ref="input"
    :id="inputId"
    :name="name || null"
    :rows="rows"
    :value="modelValue"
    :placeholder="placeholder || null"
    :readonly="readonly"
    :disabled="disabled"
    :class="{ 'bm-textarea__control--mono': monospace, 'bm-textarea__control--auto': autosize, 'bm-textarea__control--sm': size === 'sm' }"
    :aria-invalid="error ? 'true' : null"
    :aria-describedby="describedBy"
    @input="onInput"
    @blur="$emit('blur', $event)"
  )
</template>

<script>
import { nextId } from '../lib/id.js'
import KitField from '../lib/KitField.vue'
import { describedBy } from '../lib/field.js'

export default {
  name: 'BmTextarea',
  components: { KitField },
  props: {
    modelValue: { type: String, default: '' },
    label: { type: String, required: true },
    hideLabel: { type: Boolean, default: false },
    hint: { type: String, default: '' },
    error: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    id: { type: String, default: '' },
    name: { type: String, default: '' },
    size: { type: String, default: 'md', validator: v => ['sm', 'md'].includes(v) },
    labelPosition: { type: String, default: 'top', validator: v => ['top', 'side'].includes(v) },
    rows: { type: Number, default: 6 },
    placeholder: { type: String, default: '' },
    readonly: { type: Boolean, default: false },
    monospace: { type: Boolean, default: false },
    autosize: { type: Boolean, default: false }
  },
  emits: ['update:modelValue', 'blur'],
  data() {
    return { uid: nextId('bm-textarea') }
  },
  computed: {
    inputId() { return this.id || this.uid },
    describedBy() { return describedBy(this.inputId, this.hint, this.error) }
  },
  watch: {
    modelValue() { if (this.autosize) this.$nextTick(this.resize) }
  },
  mounted() {
    if (this.autosize) this.resize()
  },
  methods: {
    onInput(e) {
      this.$emit('update:modelValue', e.target.value)
      if (this.autosize) this.resize()
    },
    // Grow with the text; never shrink below rows.
    resize() {
      const el = this.$refs.input
      if (!el) return
      el.style.height = 'auto'
      if (el.scrollHeight) el.style.height = el.scrollHeight + 2 + 'px'
    },
    focus() { this.$refs.input.focus() },
    setSelection(start, end = start) {
      const el = this.$refs.input
      el.focus()
      el.setSelectionRange(start, end)
    },
    getSelection() {
      const el = this.$refs.input
      return { start: el.selectionStart, end: el.selectionEnd }
    }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-textarea__control
  field-box()
  display block
  resize vertical
  line-height 1.4
  &::placeholder
    color var(--bm-muted)
  &:focus-visible
    focus-ring()
  &:disabled
    opacity 0.6
  &[aria-invalid="true"]
    border-color var(--bm-error)
.bm-textarea__control--sm
  field-box-sm()
.bm-textarea__control--mono
  font-family $font-mono
.bm-textarea__control--auto
  overflow hidden
  resize none
</style>
