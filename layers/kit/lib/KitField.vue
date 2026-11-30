<template lang="pug">
.bm-field(:class="classes")
  label.bm-field__label(:id="labelId" :for="forId" :class="{ 'bm-field__label--hidden': hideLabel }") {{ label }}
  .bm-field__body
    slot
    p.bm-field__hint(v-if="hint" :id="hintId") {{ hint }}
    p.bm-field__error(v-if="error" :id="errorId" role="alert") {{ error }}
</template>

<script>
// Label, hint and error around one control. Used by BmInput, BmTextarea,
// BmSelect and BmCombobox. Internal: not auto-registered (lib/, not components/).
export default {
  name: 'KitField',
  props: {
    label: { type: String, required: true },
    hideLabel: { type: Boolean, default: false },
    hint: { type: String, default: '' },
    error: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    forId: { type: String, required: true },
    size: { type: String, default: 'md' },
    labelPosition: { type: String, default: 'top' }
  },
  computed: {
    classes() {
      return {
        'bm-field--error': !!this.error,
        'bm-field--disabled': this.disabled,
        'bm-field--sm': this.size === 'sm',
        // A hidden label takes no column.
        'bm-field--side': this.labelPosition === 'side' && !this.hideLabel,
        'bm-field--top': this.labelPosition !== 'side' && !this.hideLabel
      }
    },
    labelId() { return this.forId + '-label' },
    hintId() { return this.forId + '-hint' },
    errorId() { return this.forId + '-error' }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

// position relative keeps the screen-reader-only label and the select arrow
// inside the field, so they never stretch a scrolling parent.
.bm-field
  position relative
  display block
  min-width 0
.bm-field__body
  position relative
  min-width 0
field-parts()
// Label and control on one row. Parents align a form by setting
// --bm-label-width on a common ancestor.
.bm-field--side
  display grid
  grid-template-columns var(--bm-label-width, 8rem) minmax(0, 1fr)
  column-gap 0.75rem
  align-items start
  .bm-field__label
    margin 0
    padding-top 0.4rem
    overflow-wrap anywhere
.bm-field--side.bm-field--sm .bm-field__label
  padding-top 0.25rem
.bm-field--sm .bm-field__label
  font-size 0.9em
// Phones: the label stays on the control's line, in a narrower column (a
// long label wraps inside it), for top labels too. A textarea keeps its
// label above it, so the text gets the whole width.
@media (max-width: 699.98px)
  .bm-field--side, .bm-field--top:not(.bm-textarea)
    display grid
    grid-template-columns var(--bm-label-width, 6.5rem) minmax(0, 1fr)
    column-gap 0.5rem
    align-items start
    .bm-field__label
      margin 0
      padding-top 0.4rem
      overflow-wrap anywhere
  .bm-field--top.bm-field--sm:not(.bm-textarea) .bm-field__label
    padding-top 0.25rem
</style>
