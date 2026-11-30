<template lang="pug">
bm-table.folders-table-wrap
  table.folders-table
    thead
      tr
        th.name(scope="col") {{ $t('folders.colFolder') }}
        th.num(scope="col") {{ $t('folders.colMessages') }}
        th.num(scope="col") {{ $t('folders.colUnseen') }}
        th.num(scope="col") {{ $t('folders.colSize') }}
        th.num(scope="col") {{ $t('folders.colSubtotal') }}
        th.toggle(scope="col") {{ $t('folders.colView') }}
        th.toggle(scope="col") {{ $t('folders.colSubscribed') }}
        th.actions(scope="col") {{ $t('folders.colActions') }}
    tbody
      tr(v-for="f in folders" :key="f.path" :data-path="f.path" :class="{ special: !!f.role, group: f.noSelect }")
        th.name(scope="row" :style="{ paddingLeft: indent(f) }")
          span.cell
            bm-icon(:name="iconOf(f)")
            span.label {{ f.name }}
            span.hint(v-if="f.noSelect") {{ $t('folders.noSelect') }}
        td.num.total {{ f.noSelect ? '' : f.total }}
        td.num.unseen {{ f.unseen ? f.unseen : '' }}
        td.num.size {{ sizeOf(f) }}
        td.num.subtotal {{ subtotalOf(f) }}
        td.toggle.view
          bm-button(
            v-if="!f.noSelect"
            icon="thread" size="sm"
            :pressed="threaded.includes(f.path)"
            :title="$t(threaded.includes(f.path) ? 'folders.noThreads' : 'folders.threads', { name: f.name })"
            @click="$emit('thread', f, !threaded.includes(f.path))"
          )
        td.toggle
          bm-button(
            icon="subscribe" size="sm"
            :pressed="f.subscribed"
            :title="$t(f.subscribed ? 'folders.unsubscribe' : 'folders.subscribe', { name: f.name })"
            :disabled="busy === f.path || f.role === 'inbox'"
            @click="$emit('subscribe', f, !f.subscribed)"
          )
        td.actions
          bm-button(
            icon="rename" size="sm"
            :title="locked(f) ? $t('folders.special') : $t('folders.renameNamed', { name: f.name })"
            :disabled="locked(f) || busy === f.path"
            @click="$emit('rename', f)"
          )
          bm-button(
            icon="delete" size="sm"
            :title="locked(f) ? $t('folders.special') : $t('folders.deleteNamed', { name: f.name })"
            :disabled="locked(f) || busy === f.path"
            @click="$emit('delete', f)"
          )
    tfoot
      tr
        th.name(scope="row") {{ $t('folders.allFolders') }}
        td.num.total {{ totals.total }}
        td.num.unseen {{ totals.unseen || '' }}
        td.num.size {{ sizesLoaded ? size(totals.size) : '' }}
        td
        td
        td
        td
</template>

<script>
import { formatSize, grandTotal, isProtected, subtotals } from '../lib/tree.js'

const ROLE_ICONS = { inbox: 'inbox', drafts: 'drafts', sent: 'sent', trash: 'trash', spam: 'spam', junk: 'spam', archive: 'folder' }

export default {
  props: {
    folders: { type: Array, required: true },
    delimiter: { type: String, required: true },
    sizesLoaded: { type: Boolean, default: false },
    busy: { type: String, default: '' },
    threaded: { type: Array, default: () => [] }
  },
  emits: ['rename', 'delete', 'subscribe', 'thread'],
  computed: {
    sums() { return subtotals(this.folders, this.delimiter) },
    totals() { return grandTotal(this.folders) }
  },
  methods: {
    size: formatSize,
    indent(f) { return `${0.75 + f.level * 1.25}rem` },
    iconOf(f) {
      if (f.role) return ROLE_ICONS[f.role]
      return f.noSelect ? 'folderGroup' : 'folder'
    },
    locked(f) { return isProtected(this.folders, f, this.delimiter) },
    sizeOf(f) { return this.sizesLoaded && !f.noSelect ? formatSize(f.size || 0) : '' },
    subtotalOf(f) {
      const s = this.sums.get(f.path)
      return this.sizesLoaded && s && s.children ? formatSize(s.size) : ''
    }
  }
}
</script>

<style lang="stylus" scoped>
// The table look (header, zebra, lines, padding) is the kit's BmTable.
.folders-table
  // Row headers (the folder names) are not bold; the column headers are.
  tbody .name
    font-weight 400

  .cell
    display inline-flex
    align-items center
    gap 0.5rem

  .num
    text-align right

  .toggle, .actions
    text-align center

  // --bm-special-folder is made for the folder pane's own background; on the
  // table's rows the special folders are bold in the normal text colour.
  .special .label
    color var(--bm-text)
    font-weight 600

  .group .label
    color var(--bm-muted)

  .hint
    color var(--bm-muted)
    font-size 0.85em
</style>
