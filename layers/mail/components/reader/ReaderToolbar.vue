<template lang="pug">
.reader-toolbar(role="toolbar" :aria-label="$t('mail.reader.toolbar')")
  .group.back
    bm-button(v-if="backLabel" icon="backToList" :label="backLabel" :title="$t('mail.reader.tip.back')" data-action="back" @click="$emit('open', null)")
    bm-button(v-else icon="close" :title="$t('mail.reader.tip.close')" data-action="close" @click="$emit('open', null)")
  .group.actions
    bm-button(
      v-if="draft"
      icon="compose"
      :label="$t('mail.reader.editDraft')"
      :title="$t('mail.reader.tip.editDraft')"
      data-action="edit-draft"
      @click="$emit('edit-draft')"
    )
    bm-button(
      v-for="a in actions"
      :key="a.id"
      :icon="a.icon"
      :label="$t(a.label)"
      :data-action="a.id"
      @click="$emit('run', a)"
    )
  //- On the right, Delete last: Images, Raw, Print, Read / Unread, Move to
  //- and its folder dropdown, Delete.
  .group.tools
    //- Pressed while remote images are shown.
    bm-button(
      icon="showImages"
      :label="$t('mail.reader.images')"
      :title="$t('mail.reader.tip.' + imagesTip)"
      :pressed="images === 'shown'"
      :disabled="images === 'none' || imagesOff"
      data-action="show-images"
      @click="$emit('toggle-images')"
    )
    bm-button(icon="viewSource" :label="$t('mail.reader.raw')" :title="$t('mail.reader.tip.source')" data-action="source" @click="$emit('source')")
    bm-button(icon="print" :label="$t('mail.reader.print')" :title="$t('mail.reader.tip.print')" data-action="print" @click="$emit('print')")
    //- A toggle whose icon and text show the message's state: Read, or
    //- Unread (pressed). A click switches it; the tooltip says so.
    bm-button.unseen(
      :icon="seen ? 'markRead' : 'markUnread'"
      :label="seen ? $t('mail.reader.read') : $t('mail.reader.unread')"
      :title="seen ? $t('mail.reader.tip.markUnread') : $t('mail.reader.tip.markRead')"
      :pressed="!seen"
      :disabled="busy"
      data-action="unseen"
      @click="$emit(seen ? 'unseen' : 'seen')"
    )
    mail-move-control.move(
      :folder="folder"
      :folders="folders"
      :tip="$t('mail.reader.tip.move')"
      :disabled="busy"
      :button-label="$t('mail.move.to')"
      button-first
      @move="$emit('move', $event)"
    )
    bm-button.delete(icon="delete" :label="$t('mail.reader.delete')" :title="$t('mail.reader.tip.delete')" :disabled="busy" data-action="delete" @click="$emit('delete')")
  //- A phone shows only Back and this menu, which holds every other
  //- button with its icon and text.
  bm-menu-button.more(icon="more" :title="$t('mail.reader.more')" align="end" :items="menuItems" @select="pickMenu")
  mail-move-dialog(:open="moveOpen" :folder="folder" :folders="folders" @move="moveTo" @close="moveOpen = false")
</template>

<script>
import MailMoveControl from '../MailMoveControl.vue'
import MailMoveDialog from '../MailMoveDialog.vue'

// The reader toolbar: Back (or Close), the actions other layers register
// (Reply, Forward...), then on the right the Images toggle (disabled when
// there is nothing to show, and in plain text, where it keeps its state),
// Raw, Print, the Read / Unread toggle (emits unseen or seen), Move to and
// its folder dropdown, and Delete last. One 4 px gap between all of them.
// Next and previous are keys only (j / k and the arrows). Every control is
// the kit's normal (md) size, so they line up. On phones the toolbar is one row: Back on the left and a
// menu (three dots) on the right with every other action, icon and text;
// its Move to opens a dialog to pick the folder.
// folders: the folder tree in display order.
export default {
  name: 'ReaderToolbar',
  components: { MailMoveControl, MailMoveDialog },
  props: {
    folder: { type: String, required: true },
    folders: { type: Array, default: () => [] },
    actions: { type: Array, default: () => [] },
    flags: { type: Object, required: true },
    busy: { type: Boolean, default: false },
    backLabel: { type: String, default: '' },
    // Remote images: 'none' (nothing to show), 'hidden' (blocked) or 'shown'.
    images: { type: String, default: 'none' },
    // Plain text is shown: the images toggle is disabled but keeps its state.
    imagesOff: { type: Boolean, default: false },
    // The message is in the Drafts folder: show Edit draft.
    draft: { type: Boolean, default: false }
  },
  emits: ['edit-draft', 'run', 'delete', 'move', 'unseen', 'seen', 'toggle-images', 'source', 'print', 'open'],
  data() {
    return { moveOpen: false }
  },
  computed: {
    // The phone menu: the toolbar's buttons with their icons and text.
    // Read / Unread shows the state, as the button does.
    menuItems() {
      const t = k => this.$t('mail.reader.' + k)
      return [
        ...(this.draft ? [{ id: 'edit-draft', icon: 'compose', label: t('editDraft') }] : []),
        ...this.actions.map(a => ({ id: 'action:' + a.id, icon: a.icon, label: this.$t(a.label) })),
        { id: 'move', icon: 'move', label: this.$t('mail.move.toMenu'), disabled: this.busy },
        { id: 'unseen', icon: this.seen ? 'markRead' : 'markUnread', label: this.seen ? t('read') : t('unread'), disabled: this.busy },
        { id: 'delete', icon: 'delete', label: t('delete'), disabled: this.busy },
        { id: 'show-images', icon: 'showImages', label: this.images === 'shown' ? t('hideImages') : t('showImages'), disabled: this.images === 'none' || this.imagesOff },
        { id: 'source', icon: 'viewSource', label: t('raw') },
        { id: 'print', icon: 'print', label: t('print') }
      ]
    },
    seen() {
      return this.flags.seen
    },
    imagesTip() {
      if (this.imagesOff) return 'imagesPlainText'
      return this.images === 'shown' ? 'hideImages' : this.images === 'hidden' ? 'showImages' : 'noImages'
    }
  },
  methods: {
    pickMenu(id) {
      if (id.startsWith('action:')) {
        const a = this.actions.find(x => 'action:' + x.id === id)
        if (a) this.$emit('run', a)
        return
      }
      switch (id) {
        case 'move': this.moveOpen = true; break
        case 'unseen': this.$emit(this.seen ? 'unseen' : 'seen'); break
        case 'show-images': this.$emit('toggle-images'); break
        default: this.$emit(id)
      }
    },
    moveTo(target) {
      this.moveOpen = false
      this.$emit('move', target)
    }
  }
}
</script>

<style lang="stylus" scoped>
.reader-toolbar
  display flex
  flex-wrap wrap
  align-items center
  gap 4px
  padding 6px 10px
  border-bottom 1px solid var(--bm-border)
  background var(--bm-background)

.group
  display flex
  flex-wrap wrap
  align-items center
  gap 4px

// An empty group adds no gap.
.group:empty
  display none

.tools
  margin-left auto

.more
  display none

// Phones: Back on the left, the menu on the right, nothing else.
@media (max-width: 699.98px)
  .reader-toolbar
    flex-wrap nowrap
    gap 4px
    padding 6px 8px
  .actions, .tools
    display none
  .more
    display inline-block
    margin-left auto
</style>
