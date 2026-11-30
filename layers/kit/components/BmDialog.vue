<template lang="pug">
teleport(to="body")
  .bm-dialog__backdrop(v-if="open" @mousedown.self="onBackdrop")
    .bm-dialog(
      ref="dialog"
      :class="'bm-dialog--' + size"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uid + '-title'"
      tabindex="-1"
      @keydown="onKey"
    )
      header.bm-dialog__head
        bm-icon.bm-dialog__icon(v-if="icon" :name="icon" :size="18")
        h2.bm-dialog__title(:id="uid + '-title'") {{ title }}
        bm-button(v-if="closable" icon="close" :title="kt('close')" @click="$emit('close')")
      .bm-dialog__body
        slot
      footer.bm-dialog__actions(v-if="$slots.actions")
        slot(name="actions")
</template>

<script>
import { kitText } from '../lib/text.js'
import { isIconName } from '../icons.js'
import { focusables } from '../lib/focus.js'
import { nextId } from '../lib/id.js'
import BmButton from './BmButton.vue'
import BmIcon from './BmIcon.vue'

// Modal dialog. Focus moves into the dialog when it opens, Tab stays inside,
// and focus goes back to where it was when it closes.
export default {
  name: 'BmDialog',
  components: { BmButton, BmIcon },
  props: {
    open: { type: Boolean, required: true },
    title: { type: String, required: true },
    icon: { type: String, validator: v => !v || isIconName(v) },
    size: { type: String, default: 'md', validator: v => ['sm', 'md', 'lg'].includes(v) },
    closable: { type: Boolean, default: true }
  },
  emits: ['close'],
  data() {
    return { uid: nextId('bm-dialog'), returnTo: null }
  },
  watch: {
    open(v) { v ? this.onOpen() : this.onClose() }
  },
  mounted() {
    if (this.open) this.onOpen()
  },
  beforeUnmount() {
    if (this.open) this.onClose()
  },
  methods: {
    kt(key, params) { return kitText(this, key, params) },
    onOpen() {
      this.returnTo = document.activeElement
      this.$nextTick(() => {
        const dialog = this.$refs.dialog
        if (!dialog) return
        // First field in the body, else the first action, else the dialog.
        const body = dialog.querySelector('.bm-dialog__body')
        const first = focusables(body)[0] || focusables(dialog.querySelector('.bm-dialog__actions'))[0]
        ;(first || dialog).focus()
      })
    },
    onClose() {
      const el = this.returnTo
      this.returnTo = null
      if (el && el.focus && document.contains(el)) this.$nextTick(() => el.focus())
    },
    onBackdrop() {
      this.$refs.dialog?.focus()
    },
    onKey(e) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        if (this.closable) {
          e.preventDefault()
          this.$emit('close')
        }
        return
      }
      if (e.key !== 'Tab') return
      const list = focusables(this.$refs.dialog)
      if (!list.length) {
        e.preventDefault()
        return
      }
      const first = list[0]
      const last = list[list.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === this.$refs.dialog)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-dialog__backdrop
  position fixed
  z-index 100
  inset 0
  display flex
  align-items center
  justify-content center
  padding 1rem
  background tint('shadow', 45%)
.bm-dialog
  display flex
  flex-direction column
  box-sizing border-box
  width 100%
  max-height calc(100vh - 2rem)
  border 1px solid var(--bm-border)
  border-radius 3px
  background var(--bm-surface)
  color var(--bm-text)
  box-shadow 0 8px 32px var(--bm-shadow)
  &:focus
    outline none
  &:focus-visible
    focus-ring()
.bm-dialog--sm
  max-width 24rem
.bm-dialog--md
  max-width 36rem
.bm-dialog--lg
  max-width 56rem
.bm-dialog__head
  display flex
  align-items center
  gap 0.5rem
  padding 0.6rem 0.6rem 0.6rem 1rem
  border-bottom 1px solid var(--bm-border)
.bm-dialog__icon
  color var(--bm-accent)
.bm-dialog__title
  flex 1 1 auto
  margin 0
  font-size 1.05rem
  font-weight 600
.bm-dialog__body
  padding 1rem
  overflow auto
.bm-dialog__actions
  display flex
  flex-wrap wrap
  justify-content flex-end
  gap 0.5rem
  padding 0.6rem 1rem
  border-top 1px solid var(--bm-border)
</style>
