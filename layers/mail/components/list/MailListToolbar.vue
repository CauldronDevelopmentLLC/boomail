<template lang="pug">
//- bm-compact-on-phone: on a phone the buttons show their icons only.
.list-toolbar.bm-compact-on-phone(role="toolbar" :aria-label="$t('mail.list.label', { folder })")
  //- Left: the open folder's name. Middle: the list tools other layers add
  //- (shared/registries.js listTool), such as search. Right: Move to and its
  //- folder dropdown, Read, Unread, Download, Delete.
  //- The name says which folder is open: the folder pane is often hidden on
  //- a phone, and the open folder may sit in a collapsed group.
  h2.heading(v-if="folder" :title="folder")
    bm-icon(:name="folderIcon")
    span.heading-text {{ folderName }}
  .group.tools(v-if="tools.length")
    component.list-tool(v-for="t in tools" :key="t.id" :is="t.component" :folder="folder" :filter="filter" :results="results" @filter="$emit('filter', $event)")
  .group.actions
    mail-move-control.move(
      :folder="folder"
      :folders="folders"
      :tip="tip('move')"
      :disabled="!selectedCount || busy"
      :button-label="$t('mail.move.to')"
      button-first
      @move="$emit('act', 'move', $event)"
    )
    bm-button.mark(icon="markRead" :label="$t('mail.list.markRead')" :title="tip('markRead')" :disabled="!selectedCount || busy" @click="$emit('act', 'seen')")
    bm-button.mark(icon="markUnread" :label="$t('mail.list.markUnread')" :title="tip('markUnread')" :disabled="!selectedCount || busy" @click="$emit('act', 'unseen')")
    bm-button.mark(icon="download" :label="$t('mail.list.download')" :title="tip('download')" :disabled="!selectedCount || busy" data-action="download" @click="$emit('download')")
    bm-button.delete(
      icon="delete"
      :label="$t('mail.list.delete')"
      :title="tip(inTrash ? 'deleteForGood' : 'delete')"
      :disabled="!selectedCount || busy"
      @click="$emit('act', 'delete')"
    )
  //- A phone: Read, Unread and Download move into this menu, with their
  //- icons and text. Move and Delete stay on the second row.
  bm-menu-button.more(icon="more" :title="$t('mail.list.more')" align="end" :items="menuItems" @select="pickMenu")
</template>

<script>
import MailMoveControl from '../MailMoveControl.vue'
import { folderIcon } from '../../lib/list/format.js'

// List actions: the open folder's name on the left, the list tools other
// layers register (search) in the middle, and Move to, mark read, mark
// unread, download and delete (to Trash) on the right. Sorting is in the
// column headers; threading is an option. No Purge, also in Trash. On phones
// the buttons show icons only (the kit's bm-compact-on-phone); the label
// stays the accessible name and the tooltip says what each does. A phone
// has two rows: the folder name, search and a menu (Read, Unread,
// Download); then the Move dropdown and button on the left, Delete on the
// right.
export default {
  name: 'MailListToolbar',
  components: { MailMoveControl },
  props: {
    folder: { type: String, required: true },
    folders: { type: Array, default: () => [] },
    selectedCount: { type: Number, default: 0 },
    // In Trash, Delete removes messages for good.
    inTrash: { type: Boolean, default: false },
    busy: { type: Boolean, default: false },
    // The quick filter text, for the list tools (search box).
    filter: { type: String, default: '' },
    // The list shows search results, not a folder (folder is then '').
    results: { type: Boolean, default: false }
  },
  // filter(text): a list tool asks to filter the list by Subject, From or To.
  // download(): save the checked messages as one .mbox.gz file.
  emits: ['act', 'filter', 'download'],
  computed: {
    // The phone menu; off until messages are checked.
    menuItems() {
      const off = !this.selectedCount || this.busy
      return [
        { id: 'seen', icon: 'markRead', label: this.$t('mail.list.markRead'), disabled: off },
        { id: 'unseen', icon: 'markUnread', label: this.$t('mail.list.markUnread'), disabled: off },
        { id: 'download', icon: 'download', label: this.$t('mail.list.download'), disabled: off }
      ]
    },
    tools() {
      return this.$registry.listTools || []
    },
    info() {
      return this.folders.find(x => x.path === this.folder) || null
    },
    folderName() {
      return this.info ? this.info.name : this.folder
    },
    folderIcon() {
      return this.info ? folderIcon(this.info, this.folders.some(x => x.parent === this.folder)) : 'folder'
    }
  },
  methods: {
    // Tooltip for a selection action; says to select first while disabled.
    tip(name) {
      const text = this.$t('mail.list.tip.' + name)
      if (!this.selectedCount) return this.$t('mail.list.tip.needsSelection', { tip: text })
      return text
    },
    pickMenu(id) {
      if (id === 'download') this.$emit('download')
      else this.$emit('act', id)
    }
  }
}
</script>

<style lang="stylus" scoped>
.list-toolbar
  display flex
  flex-wrap wrap
  align-items center
  gap 6px 24px
  padding 6px 8px
  background var(--bm-list-header)
  color var(--bm-text)
  border-bottom 1px solid var(--bm-border)

.group
  display flex
  align-items center
  gap 4px
  min-width 0

// A long name ends in an ellipsis.
.heading
  display flex
  align-items center
  gap 4px
  flex 0 1 auto
  min-width 0
  max-width 30%
  margin 0
  font-size inherit
  font-weight 600
  white-space nowrap

.heading-text
  min-width 0
  overflow hidden
  text-overflow ellipsis

// The list tools (search) in the middle.
.tools
  flex 1 1 14em
  justify-content center
  > .list-tool
    flex 0 1 28em
    min-width 0

// On the right, also when it wraps to a row of its own.
.actions
  flex none
  margin-left auto

.move
  margin-right 8px

.more
  display none

// Phones: two rows. The folder name, the search box and the menu; then the
// Move dropdown and button on the left and Delete on the right.
@media (max-width: 699.98px)
  .list-toolbar
    gap 4px 8px
  .heading
    max-width 35%
  .tools
    flex 1 1 6em
    > .list-tool
      flex 1 1 auto
  .more
    display inline-block
    flex none
  .actions
    order 1
    flex 1 1 100%
  .move
    flex 0 1 16em
    margin-right 0
  .mark
    display none
  .delete
    margin-left auto
</style>
