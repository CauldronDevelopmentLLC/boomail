<template lang="pug">
kit-field.bm-input(:label="label" :hide-label="hideLabel" :hint="hint" :error="error" :disabled="disabled" :for-id="inputId" :size="size" :label-position="labelPosition")
  .bm-input__box(:class="{ 'bm-input__box--icon': !!icon, 'bm-input__box--sm': size === 'sm', 'bm-input__box--clearable': clearable }")
    bm-icon.bm-input__icon(v-if="icon" :name="icon")
    input.bm-input__control(
      ref="input"
      :id="inputId"
      :name="name || null"
      :type="type"
      :value="modelValue"
      :placeholder="placeholder || null"
      :autocomplete="autocomplete"
      :required="required"
      :readonly="readonly"
      :disabled="disabled"
      :maxlength="maxlength ?? null"
      :multiple="multiple && type === 'email'"
      :aria-invalid="error ? 'true' : null"
      :aria-describedby="describedBy"
      @input="$emit('update:modelValue', $event.target.value)"
      @keydown.enter="$emit('enter', $event)"
      @blur="$emit('blur', $event)"
    )
    //- A bare X inside the right edge; usable only when there is text.
    button.bm-input__clear(
      v-if="clearable"
      type="button"
      :disabled="!canClear"
      :title="kt('clear')"
      :aria-label="kt('clear')"
      @click="clear"
    )
      bm-icon(name="close")
</template>

<script>
import { isIconName } from '../icons.js'
import { nextId } from '../lib/id.js'
import KitField from '../lib/KitField.vue'
import { describedBy } from '../lib/field.js'
import { kitText } from '../lib/text.js'
import BmIcon from './BmIcon.vue'

export default {
  name: 'BmInput',
  components: { KitField, BmIcon },
  props: {
    modelValue: { type: [String, Number], default: '' },
    label: { type: String, required: true },
    hideLabel: { type: Boolean, default: false },
    hint: { type: String, default: '' },
    error: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    id: { type: String, default: '' },
    name: { type: String, default: '' },
    size: { type: String, default: 'md', validator: v => ['sm', 'md'].includes(v) },
    labelPosition: { type: String, default: 'top', validator: v => ['top', 'side'].includes(v) },
    type: { type: String, default: 'text', validator: v => ['text', 'email', 'password', 'search', 'number', 'url'].includes(v) },
    icon: { type: String, validator: v => !v || isIconName(v) },
    placeholder: { type: String, default: '' },
    autocomplete: { type: String, default: 'off' },
    required: { type: Boolean, default: false },
    readonly: { type: Boolean, default: false },
    maxlength: { type: Number, default: null },
    multiple: { type: Boolean, default: false },
    clearable: { type: Boolean, default: false }
  },
  emits: ['update:modelValue', 'enter', 'blur'],
  data() {
    return { uid: nextId('bm-input') }
  },
  computed: {
    inputId() { return this.id || this.uid },
    describedBy() { return describedBy(this.inputId, this.hint, this.error) },
    canClear() { return String(this.modelValue ?? '') !== '' && !this.disabled && !this.readonly }
  },
  methods: {
    kt(key, params) { return kitText(this, key, params) },
    // Empties the field and puts the cursor back in it.
    clear() {
      this.$emit('update:modelValue', '')
      this.$refs.input.focus()
    },
    focus() { this.$refs.input.focus() },
    select() { this.$refs.input.select() }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-input__box
  position relative
  display flex
  align-items center
.bm-input__icon
  position absolute
  left 0.5rem
  color var(--bm-muted)
  pointer-events none
.bm-input__control
  field-box()
  control-height()
  padding-top 0
  padding-bottom 0
  &::placeholder
    color var(--bm-muted)
  &:focus-visible
    focus-ring()
  &:disabled
    opacity 0.6
  &[aria-invalid="true"]
    border-color var(--bm-error)
.bm-input__box--sm .bm-input__control
  field-box-sm()
  control-height('sm')
  padding-top 0
  padding-bottom 0
.bm-input__box--icon .bm-input__control
  padding-left 1.9rem
.bm-input__box--clearable .bm-input__control
  padding-right 1.9rem
  // Our X replaces the browser's own clear button in search fields.
  &::-webkit-search-cancel-button
    -webkit-appearance none
    appearance none
.bm-input__clear
  position absolute
  right 0.3rem
  display inline-flex
  align-items center
  justify-content center
  padding 0.15rem
  border 0
  border-radius 3px
  background none
  color var(--bm-muted)
  cursor pointer
  &:hover:not(:disabled)
    color var(--bm-text)
  &:focus-visible
    focus-ring()
  &:disabled
    opacity 0.35
    cursor default
</style>
