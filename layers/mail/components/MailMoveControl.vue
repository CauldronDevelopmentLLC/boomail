<template lang="pug">
.move-control(:class="{ 'button-first': buttonFirst }")
  bm-select.move-target(
    :model-value="target"
    :label="$t('mail.move.target')"
    hide-label
    :size="size"
    small-text
    :options="options"
    @update:model-value="pick"
  )
  bm-button.move-go(
    icon="move"
    :label="buttonLabel || $t('mail.move.button')"
    :size="size"
    :title="target ? tip : $t('mail.move.tipPickFirst', { tip })"
    :disabled="disabled || !target"
    data-action="move"
    @click="$emit('move', target)"
  )
</template>

<script>
import { mailList } from '../stores/list.js'
import { targetOptions } from '../lib/list/format.js'

// Move: a folder dropdown and a Move button, as in the list toolbar. The
// pick is remembered for the session (stores/list.js moveTarget), shared
// with the list. folders: the folder tree in display order (subscribed
// folders, tree order). The current folder is left out; Move stays disabled
// until a folder is picked.
//   mail-move-control(:folder="folder" :folders="ordered" :tip="..." @move="move")
export default {
  name: 'MailMoveControl',
  props: {
    folder: { type: String, required: true },
    folders: { type: Array, default: () => [] },
    tip: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    // Kit control size for both the dropdown and the button.
    size: { type: String, default: 'md' },
    // The button's text instead of Move (the list says Move to).
    buttonLabel: { type: String, default: '' },
    // On a desktop, the button before the dropdown (Move to [folder]).
    buttonFirst: { type: Boolean, default: false }
  },
  emits: ['move'],
  data() {
    return { lists: mailList }
  },
  computed: {
    options() {
      return [{ value: '', label: this.$t('mail.move.pick'), disabled: true }, ...targetOptions(this.folders, this.folder)]
    },
    // The remembered folder, unless it is this folder or gone.
    target() {
      const t = this.lists.moveTarget
      return t && t !== this.folder && this.folders.some(f => f.path === t && !f.noSelect) ? t : ''
    }
  },
  methods: {
    pick(v) {
      this.lists.moveTarget = v || ''
    }
  }
}
</script>

<style lang="stylus" scoped>
.move-control
  display flex
  align-items center
  gap 4px

// 12em, narrower when the toolbar leaves less (the reader on a phone).
.move-control
  min-width 0
.move-target
  flex 0 1 12em
  min-width 6em
.move-go
  flex none

@media (min-width: 700px)
  .button-first .move-go
    order -1
</style>
