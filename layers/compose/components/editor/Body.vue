<template lang="pug">
.editor-body
  bm-textarea(
    ref="text"
    :model-value="modelValue"
    :label="$t('compose.body')"
    hide-label
    :rows="14"
    monospace
    @update:model-value="$emit('update:modelValue', $event)"
    @blur="onBlur"
  )
  p.notice(v-if="notice" role="status")
    bm-icon(name="info" :size="14")
    span {{ notice }}
</template>

<script>
// The plain text body. Replies quote with "> ". The signature chunk lives in
// the text; the page tracks where it is (utils/signature.js). The box starts
// at 14 rows; the kit textarea lets the user drag it taller (resize vertical).
// On blur it emits cursor with the selection { start, end } the user left, so
// the page can insert text there after focus moved to the AI pane.
export default {
  name: 'EditorBody',
  props: {
    modelValue: { type: String, default: '' },
    notice: { type: String, default: '' } // such as "Signature not updated"
  },
  emits: ['update:modelValue', 'cursor'],
  methods: {
    onBlur() {
      const sel = this.$refs.text?.getSelection?.()
      if (sel) this.$emit('cursor', { start: sel.start, end: sel.end })
    },
    // The live selection while the text has focus, else null.
    selection() {
      const active = typeof document !== 'undefined' ? document.activeElement : null
      if (!active || !this.$el?.contains?.(active)) return null
      return this.$refs.text?.getSelection?.() || null
    },
    // Puts the cursor at pos (the user's writing spot) and focuses the text.
    focusAt(pos = 0) {
      const t = this.$refs.text
      t?.focus?.()
      t?.setSelection?.(pos, pos)
    }
  }
}
</script>

<style lang="stylus" scoped>
.editor-body
  display flex
  flex-direction column
  gap 4px
.notice
  display flex
  align-items center
  gap 6px
  margin 0
  color var(--bm-muted)
  font-size 0.9em
</style>
