<template lang="pug">
.editor-options
  bm-menu-button(
    :icon="priorityIcon"
    :label="$t('compose.priorityLabel', { priority: priorityName })"
    :items="priorityItems"
    @select="$emit('update:priority', $event)"
  )
  bm-checkbox.mdn(
    :model-value="requestMdn"
    :label="$t('compose.requestMdn')"
    @update:model-value="$emit('update:requestMdn', $event)"
  )
</template>

<script>
// Priority and read receipt request. The compose page puts them on the send
// bar's row, after Add signature; they keep their text on phones.
const PRIORITIES = ['high', 'normal', 'low']
const ICONS = { high: 'priorityHigh', normal: 'flag', low: 'priorityLow' }

export default {
  name: 'EditorOptions',
  props: {
    priority: { type: String, default: 'normal' },
    requestMdn: { type: Boolean, default: false }
  },
  emits: ['update:priority', 'update:requestMdn'],
  computed: {
    priorityName() { return this.$t(`compose.priority.${this.priority}`) },
    priorityIcon() { return ICONS[this.priority] || 'flag' },
    priorityItems() {
      return PRIORITIES.map(p => ({ id: p, label: this.$t(`compose.priority.${p}`), icon: ICONS[p], checked: p === this.priority }))
    }
  }
}
</script>

<style lang="stylus" scoped>
// No box of its own: Priority and the receipt are items of the send bar's
// row, so on a phone Priority fits beside the icon buttons and only the
// receipt wraps.
.editor-options
  display contents
.mdn
  font-size 0.9em
  color var(--bm-muted)
</style>
