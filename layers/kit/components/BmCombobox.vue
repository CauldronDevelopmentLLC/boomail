<template lang="pug">
kit-field.bm-combobox(:label="label" :hide-label="hideLabel" :hint="hint" :error="error" :disabled="disabled" :for-id="inputId" :size="size" :label-position="labelPosition" @focusout="onFocusOut")
  .bm-combobox__box(:class="{ 'bm-combobox__box--sm': size === 'sm', 'bm-combobox__box--open': open, 'bm-combobox__box--invalid': !!error, 'bm-combobox__box--disabled': disabled }")
    input.bm-combobox__input(
      ref="input"
      :id="inputId"
      :name="name || null"
      type="text"
      role="combobox"
      autocomplete="off"
      spellcheck="false"
      :value="text"
      :size="wild ? Math.max(local.length, 4) : null"
      :readonly="!wild"
      :disabled="disabled"
      :placeholder="(wild ? 'name' : placeholder) || null"
      aria-autocomplete="none"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="listId"
      :aria-activedescendant="open && cursor >= 0 ? optionId(cursor) : null"
      :aria-invalid="error ? 'true' : null"
      :aria-describedby="describedBy"
      :class="{ 'bm-combobox__input--wild': wild }"
      @input="onInput"
      @keydown="onKey"
      @click="onClick"
    )
    span.bm-combobox__suffix(v-if="wild" :id="inputId + '-suffix'" @click="focus") @{{ domain }}
    span.bm-combobox__fill(v-if="wild" @click="focus")
    button.bm-combobox__toggle(
      type="button"
      tabindex="-1"
      :aria-label="kt('showAddresses')"
      :title="kt('showAddresses')"
      :disabled="disabled"
      @mousedown.prevent
      @click="toggle"
    )
      bm-icon(name="menu")
  ul.bm-combobox__list(v-show="open" :id="listId" role="listbox" :aria-label="label")
    li.bm-combobox__option(
      v-for="(e, i) in entries"
      :key="e.value"
      :id="optionId(i)"
      role="option"
      :aria-selected="i === index ? 'true' : 'false'"
      :class="{ 'bm-combobox__option--active': i === cursor }"
      @mousedown.prevent
      @mousemove="cursor = i"
      @click="pick(i)"
    )
      span.bm-combobox__option-label {{ e.label || e.value }}
      span.bm-combobox__option-value(v-if="e.label && e.label !== e.value") {{ e.value }}
      span.bm-combobox__option-hint(v-if="e.hint") {{ e.hint }}
</template>

<script>
import { kitText } from '../lib/text.js'
import { cleanLocal, domainOf, isWildcard, matchEntry } from '../lib/address.js'
import { describedBy } from '../lib/field.js'
import { nextId } from '../lib/id.js'
import KitField from '../lib/KitField.vue'
import BmIcon from './BmIcon.vue'

// The From field. A fixed entry is used as it is. On a wildcard entry
// (*@jo.example.com) the user types only the name before the @.
// modelValue may also be a wildcard value ("*@b.c") to pick that entry with
// an empty name part.
export default {
  name: 'BmCombobox',
  components: { KitField, BmIcon },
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
    entries: { type: Array, required: true },
    placeholder: { type: String, default: '' }
  },
  emits: ['update:modelValue', 'select'],
  data() {
    return { uid: nextId('bm-combobox'), index: -1, local: '', open: false, cursor: -1 }
  },
  computed: {
    inputId() { return this.id || this.uid },
    listId() { return this.inputId + '-list' },
    entry() { return this.entries[this.index] || null },
    wild() { return !!this.entry && isWildcard(this.entry.value) },
    domain() { return this.wild ? domainOf(this.entry.value) : '' },
    text() { return this.wild ? this.local : (this.entry ? this.entry.value : '') },
    // The complete address, or "" while the name part is empty.
    address() {
      if (!this.entry) return ''
      if (!this.wild) return this.entry.value
      return this.local ? `${this.local}@${this.domain}` : ''
    },
    describedBy() {
      const ids = [this.wild && this.inputId + '-suffix', describedBy(this.inputId, this.hint, this.error)].filter(Boolean)
      return ids.length ? ids.join(' ') : null
    }
  },
  watch: {
    modelValue: { handler(v) { this.sync(v, false) }, immediate: true },
    // Parents often rebuild entries (new hints) on every pick. Keep a wildcard
    // entry picked with an empty name part when it is still in the list.
    entries: {
      handler(next, prev) {
        const kept = prev?.[this.index]?.value
        if (!this.modelValue && isWildcard(kept)) {
          const i = next.findIndex(e => e.value === kept)
          if (i >= 0) {
            this.index = i
            return
          }
        }
        this.sync(this.modelValue, true)
      },
      deep: true
    }
  },
  methods: {
    kt(key, params) { return kitText(this, key, params) },
    optionId(i) { return `${this.inputId}-opt-${i}` },
    sync(value, force) {
      if (!force && value === this.address) return
      const m = matchEntry(this.entries, value)
      if (m) {
        this.index = m.index
        this.local = m.local
      } else if (!value && this.wild && !force) {
        this.local = ''
      } else {
        this.index = -1
        this.local = ''
      }
    },
    emitValue() { this.$emit('update:modelValue', this.address) },
    show(cursor) {
      if (this.disabled || !this.entries.length) return
      this.open = true
      this.cursor = cursor ?? (this.index >= 0 ? this.index : 0)
      this.$nextTick(this.scrollToCursor)
    },
    close() {
      this.open = false
      this.cursor = -1
    },
    toggle() {
      if (this.open) this.close()
      else this.show()
      this.$refs.input.focus()
    },
    pick(i) {
      const e = this.entries[i]
      if (!e) return
      const keep = this.wild && isWildcard(e.value) ? this.local : ''
      this.index = i
      this.local = keep
      this.close()
      this.emitValue()
      this.$emit('select', i)
      if (isWildcard(e.value)) this.$nextTick(() => { this.$refs.input.focus(); this.$refs.input.select() })
    },
    onInput(e) {
      if (!this.wild) {
        e.target.value = this.text
        return
      }
      const clean = cleanLocal(e.target.value)
      if (clean !== e.target.value) e.target.value = clean
      this.local = clean
      this.emitValue()
    },
    onClick() {
      if (!this.wild) this.toggle()
    },
    onKey(e) {
      if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault()
        if (e.key === 'ArrowDown') this.show()
        else this.close()
        return
      }
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault()
          if (!this.open) this.show()
          else this.moveTo(Math.min(this.cursor + 1, this.entries.length - 1))
          return
        case 'ArrowUp':
          e.preventDefault()
          if (!this.open) this.show()
          else this.moveTo(Math.max(this.cursor - 1, 0))
          return
        case 'Home':
        case 'End':
          if (!this.open) return
          e.preventDefault()
          this.moveTo(e.key === 'Home' ? 0 : this.entries.length - 1)
          return
        case 'Enter':
          if (this.open && this.cursor >= 0) {
            e.preventDefault()
            this.pick(this.cursor)
          }
          return
        case 'Escape':
          if (this.open) {
            e.preventDefault()
            e.stopPropagation()
            this.close()
          }
          return
        case 'Tab':
          this.close()
          return
        case '@':
          e.preventDefault()
          return
      }
      if (!this.wild && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === ' ') {
          e.preventDefault()
          this.show()
        } else if (e.key.length === 1) {
          this.jump(e.key)
        }
      }
    },
    // On a fixed entry, a letter jumps to the next entry that starts with it.
    jump(ch) {
      const c = ch.toLowerCase()
      const n = this.entries.length
      const from = this.open ? this.cursor : this.index
      for (let k = 1; k <= n; k++) {
        const i = (Math.max(from, -1) + k + n) % n
        const e = this.entries[i]
        if ((e.label || e.value).toLowerCase().startsWith(c) || e.value.toLowerCase().startsWith(c)) {
          if (this.open) this.moveTo(i)
          else this.show(i)
          return
        }
      }
    },
    moveTo(i) {
      this.cursor = i
      this.$nextTick(this.scrollToCursor)
    },
    scrollToCursor() {
      const el = this.cursor >= 0 && this.$el.querySelectorAll('[role="option"]')[this.cursor]
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' })
    },
    onFocusOut(e) {
      if (!e.relatedTarget || !this.$el.contains(e.relatedTarget)) this.close()
    },
    focus() {
      this.$refs.input.focus()
      if (this.wild && !this.local) this.$refs.input.select()
    }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-combobox__box
  field-box()
  control-height()
  display flex
  align-items center
  padding 0 0 0 0.5rem
  cursor text
  &:focus-within
    focus-ring()
.bm-combobox__box--sm
  control-height('sm')
  min-height $control-h-sm
  padding-left 0.4rem
  font-size 0.9em
.bm-combobox__box--invalid
  border-color var(--bm-error)
.bm-combobox__box--disabled
  opacity 0.6
.bm-combobox__input
  flex 1 1 auto
  min-width 0
  align-self stretch
  padding 0
  border 0
  background transparent
  color var(--bm-text)
  font inherit
  outline none
  cursor pointer
  &::placeholder
    color var(--bm-muted)
.bm-combobox__input--wild
  flex 0 1 auto
  width auto
  cursor text
  text-align right
.bm-combobox__suffix
  flex none
  color var(--bm-text)
  white-space nowrap
.bm-combobox__fill
  flex 1 1 auto
  align-self stretch
.bm-combobox__toggle
  display inline-flex
  align-items center
  align-self stretch
  padding 0 0.5rem
  border 0
  border-radius 0 3px 3px 0
  cursor pointer
  control-states('var(--bm-surface)', 'var(--bm-muted)', 'transparent', 'transparent')
  &:hover:not(:disabled)
    color var(--bm-text)
.bm-combobox__list
  position absolute
  z-index 50
  left 0
  right 0
  max-height 18rem
  margin 0.25rem 0 0
  padding 0.25rem 0
  overflow-y auto
  list-style none
  border 1px solid var(--bm-border)
  border-radius 3px
  background var(--bm-surface)
  color var(--bm-text)
  box-shadow 0 4px 16px var(--bm-shadow)
.bm-combobox__option
  display flex
  flex-wrap wrap
  align-items baseline
  gap 0 0.5rem
  padding 0.3rem 0.6rem
  cursor pointer
  &[aria-selected="true"]
    font-weight 600
.bm-combobox__option--active
  background selected-bg()
  color var(--bm-text)
.bm-combobox__option-value
  color var(--bm-muted)
.bm-combobox__option-hint
  flex-basis 100%
  color var(--bm-muted)
  font-size 0.85em
</style>
