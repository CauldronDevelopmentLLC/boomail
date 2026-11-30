<template lang="pug">
bm-dialog(:open="open" :title="$t('mail.move.target')" icon="move" size="sm" @close="$emit('close')")
  bm-select.move-dialog-target(
    :model-value="target"
    :label="$t('mail.move.target')"
    hide-label
    :options="options"
    @update:model-value="pick"
  )
  template(#actions)
    bm-button(icon="cancel" :label="$t('mail.move.cancel')" @click="$emit('close')")
    bm-button(icon="move" :label="$t('mail.move.button')" :disabled="!target" data-action="move-confirm" @click="confirm")
</template>

<script>
import { mailList } from '../stores/list.js'
import { targetOptions } from '../lib/list/format.js'

// Move in a dialog (the message view's menu on a phone): pick the folder,
// then Move. The pick is the same remembered target as the Move control's
// (stores/list.js moveTarget). folders: the folder tree in display order.
//   mail-move-dialog(:open="moveOpen" :folder="folder" :folders="folders" @move="move" @close="moveOpen = false")
export default {
  name: 'MailMoveDialog',
  props: {
    open: { type: Boolean, required: true },
    folder: { type: String, required: true },
    folders: { type: Array, default: () => [] }
  },
  // move(target), then the parent closes the dialog; close(): Cancel or Escape.
  emits: ['move', 'close'],
  data() {
    return { lists: mailList }
  },
  computed: {
    options() {
      return [{ value: '', label: this.$t('mail.move.pick'), disabled: true }, ...targetOptions(this.folders, this.folder)]
    },
    target() {
      const t = this.lists.moveTarget
      return t && t !== this.folder && this.folders.some(f => f.path === t && !f.noSelect) ? t : ''
    }
  },
  methods: {
    pick(v) {
      this.lists.moveTarget = v || ''
    },
    confirm() {
      if (this.target) this.$emit('move', this.target)
    }
  }
}
</script>
