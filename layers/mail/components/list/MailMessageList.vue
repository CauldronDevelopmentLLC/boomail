<template lang="pug">
.message-list(:class="{ narrow }" :style="{ '--list-columns': grid }" @keydown.capture="onKey")
  .head
    span.cell.col-check
      bm-checkbox.check(
        :model-value="allChecked"
        :indeterminate="someChecked && !allChecked"
        :label="$t('mail.list.selectAll')"
        :disabled="!messages.length"
        @update:model-value="$emit('update:selected', $event ? messages.map(keyOf) : [])"
      )
    span.cell(v-for="c in columns" :key="c" :class="'col-' + c")
      bm-sort-header.sort-head(
        v-if="sortable && sortFor[c]"
        :class="{ sorted: sort === sortFor[c] }"
        :direction="sort === sortFor[c] ? dir : null"
        :align="END_ALIGNED.includes(c) ? 'end' : 'start'"
        :label="$t('mail.list.col.' + c)"
        :title="$t('mail.list.tip.sortColumn', { column: $t('mail.list.col.' + c) })"
        @sort="$emit('sort', sortFor[c])"
      )
      span(v-else aria-hidden="true") {{ $t('mail.list.col.' + c) }}
  bm-virtual-list.rows(
    ref="vlist"
    :items="rows"
    :item-key="itemKey"
    :item-height="rowHeight"
    :selected="selected"
    :active="active"
    :label="label"
    @update:selected="$emit('update:selected', $event.filter(k => !isGroupKey(k)))"
    @open="k => isGroupKey(k) || $emit('open', k)"
  )
    template(#default="{ item, index, selected: isSelected }")
      //- grouped: a heading row before each folder's rows, as in SquirrelMail's
      //- search results. It cannot be checked or opened.
      .row.group-row(v-if="item.group" :data-folder="item.folder" @click.stop)
        bm-icon.group-icon(name="folder" :size="14")
        span.group-name(:title="item.folder") {{ folderName(item.folder) }}
      //- A checked row looks like any other row; only its checkbox shows it.
      .row(
        v-else
        :class="{ alt: index % 2 === 1, unseen: !item.flags.seen }"
        :data-uid="item.uid"
        :data-folder="item.folder || folder"
        @click.stop="onRowClick(index, $event)"
        @dblclick.stop
      )
        span.cell.col-check
          bm-checkbox.check(:model-value="isSelected" :label="$t('mail.list.selectOne', { subject: subjectText(item) })")
        span.cell(v-for="c in columns" :key="c" :class="'col-' + c" :title="c === 'date' ? dateTitle(item.date) : null")
          template(v-if="c === 'flags'")
            span.marker.answered(v-if="item.flags.answered" :title="$t('mail.list.answered')") {{ $t('mail.list.answeredMark') }}
            span.marker.attachment(v-if="item.attachment" :title="$t('mail.list.attachment')") +
          template(v-else-if="c === 'from'") {{ fromText(item) }}
          template(v-else-if="c === 'to'") {{ addresses(item.to) }}
          template(v-else-if="c === 'date'") {{ dateText(item.date) }}
          template(v-else-if="c === 'size'") {{ size(item.size) }}
          router-link.subject(
            v-else-if="c === 'subject'"
            :to="messageHref(item)"
            :style="indent(item)"
            @click.stop="$emit('link', keyOf(item))"
          ) {{ subjectText(item) }}
    template(#empty)
      bm-empty-state(icon="empty" :title="$t('mail.list.empty')" :text="filter ? $t('mail.list.noMatch', { q: filter }) : emptyText || $t('mail.list.emptyText')")
</template>

<script>
import { href } from '#shared/routes.js'
import { addressText, sizeText, listDate, listDateTitle, COLUMN_SORT } from '../../lib/list/format.js'

const WIDTHS = {
  flags: '52px', from: 'minmax(0, 12em)', to: 'minmax(0, 12em)', date: '6.5em',
  subject: 'minmax(0, 1fr)', size: '5em', priority: '2em'
}

// Columns whose text is right-aligned, header and rows alike.
const END_ALIGNED = ['date', 'size']

// Below this window width rows use two lines and the column header hides.
const NARROW_QUERY = '(max-width: 700px)'
const NARROW_ROW = 50

const MOVES = ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End']

// The rows of one page, selected with checkboxes as in SquirrelMail.
// Columns come from the list prefs, in their order; every second row uses
// the theme's alternate row color. Unread rows are bold; the flags column
// shows SquirrelMail's markers: A answered, + has an attachment.
//   The subject is a link to the message view: the only click that opens.
//   A click anywhere else on a row toggles its checkbox; Shift-click checks
//   the range from the last toggled row. The header checkbox checks all.
//   Keys: arrows, Page Up/Down, Home and End move the focus row (they do
//   not change the checked rows), Space toggles it, Enter opens it.
// selected holds the checked uids. Emits update:selected, open(uid) for
// Enter, link(uid) when the subject link is followed, and sort(field)
// from a column header (Date sorts by arrival time).
export default {
  name: 'MailMessageList',
  props: {
    messages: { type: Array, required: true },
    // The folder of rows that do not say their own (row.folder wins).
    folder: { type: String, default: '' },
    // The row field that identifies a row: uid in a folder; key for rows
    // from many folders (search results).
    itemKey: { type: String, default: 'uid' },
    // A heading row before each run of rows from one folder.
    grouped: { type: Boolean, default: false },
    // folder path -> name, for the headings.
    folderName: { type: Function, default: p => p },
    // false: the column headers do not sort (search results).
    sortable: { type: Boolean, default: true },
    // The empty state's text when nothing is filtered ('' for a folder's).
    emptyText: { type: String, default: '' },
    sort: { type: String, default: 'arrival' },
    dir: { type: String, default: 'desc' },
    columns: { type: Array, required: true },
    // the quick filter text; when set, the empty state says nothing matched
    filter: { type: String, default: '' },
    selected: { type: Array, default: () => [] },
    active: { type: [Number, String], default: null },
    display: { type: Object, default: () => ({}) },
    label: { type: String, required: true },
    // In Sent and Drafts the From column shows the recipients.
    showTo: { type: Boolean, default: false },
    // In Drafts the subject opens compose to continue the draft.
    drafts: { type: Boolean, default: false }
  },
  emits: ['update:selected', 'open', 'link', 'sort'],
  data() {
    return { narrow: false, anchor: null, sortFor: COLUMN_SORT, END_ALIGNED }
  },
  computed: {
    // The list's rows: the messages, with a heading before each folder's
    // run when grouped. A heading's key starts with \u0001.
    rows() {
      if (!this.grouped) return this.messages
      const out = []
      let last = null
      for (const m of this.messages) {
        if (m.folder !== last) {
          last = m.folder
          out.push({ group: true, folder: m.folder, [this.itemKey]: `\u0001${m.folder}` })
        }
        out.push(m)
      }
      return out
    },
    // Phones get two-line rows: sender, markers and date, then the subject.
    rowHeight() {
      return this.narrow ? NARROW_ROW : 28
    },
    allChecked() {
      return this.messages.length > 0 && this.messages.every(m => this.selected.includes(this.keyOf(m)))
    },
    someChecked() {
      return this.selected.length > 0
    },
    grid() {
      return ['1.6em', ...this.columns.map(c => WIDTHS[c] || 'minmax(0, 1fr)')].join(' ')
    }
  },
  mounted() {
    if (typeof window === 'undefined' || !window.matchMedia) return
    this.mq = window.matchMedia(NARROW_QUERY)
    this.onMedia = () => { this.narrow = this.mq.matches }
    this.onMedia()
    this.mq.addEventListener?.('change', this.onMedia)
  },
  beforeUnmount() {
    this.mq?.removeEventListener?.('change', this.onMedia)
  },
  methods: {
    keyOf(m) {
      return m[this.itemKey]
    },
    isGroupKey(k) {
      return typeof k === 'string' && k.startsWith('\u0001')
    },
    subjectText(m) {
      return m.subject || this.$t('mail.list.noSubject')
    },
    messageHref(m) {
      const folder = m.folder || this.folder
      if (this.drafts) return href('compose', { mode: 'draft', folder, uid: m.uid })
      return href('message', { folder, uid: m.uid })
    },
    vlist() {
      return this.$refs.vlist
    },
    // The kit list's focus row. BmVirtualList has no prop for a check-box
    // list yet, so this sets its cursor directly (see the R1 report).
    setCursor(i) {
      const vl = this.vlist()
      if (!vl || i < 0) return
      vl.cursor = i
      vl.anchor = i
      vl.ensureVisible?.(i)
    },
    onRowClick(i, e) {
      // A click on the checkbox's label reaches the checkbox as a second
      // click; handle only that one.
      if (e.target?.closest?.('label') && e.target.tagName !== 'INPUT') return
      const input = e.target?.tagName === 'INPUT' ? e.target : null
      if (input) e.preventDefault()
      const row = this.rows[i]
      if (!row || row.group) return
      const uid = this.keyOf(row)
      let next
      if (e.shiftKey && this.anchor !== null && this.anchor < this.rows.length) {
        const [lo, hi] = this.anchor < i ? [this.anchor, i] : [i, this.anchor]
        const range = this.rows.slice(lo, hi + 1).filter(m => !m.group).map(m => this.keyOf(m))
        next = [...new Set([...this.selected, ...range])]
      } else {
        next = this.selected.includes(uid) ? this.selected.filter(u => u !== uid) : [...this.selected, uid]
        this.anchor = i
      }
      this.setCursor(i)
      this.vlist()?.$el?.focus?.({ preventScroll: true })
      this.$emit('update:selected', next)
      // The browser puts back a prevented checkbox click after the handlers
      // (and after Vue's update), so set the box once that is done.
      if (input) setTimeout(() => { input.checked = this.selected.includes(uid) })
    },
    onKey(e) {
      if (!MOVES.includes(e.key) || e.ctrlKey || e.metaKey || e.altKey) return
      const vl = this.vlist()
      const n = this.rows.length
      if (!vl || !n || !vl.$el?.contains(e.target)) return
      e.preventDefault()
      e.stopPropagation()
      const page = Math.max(1, Math.floor((vl.$el.clientHeight || 600) / this.rowHeight) - 1)
      const at = vl.cursor ?? 0
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + page, PageUp: at - page, Home: 0, End: n - 1 }[e.key]
      this.setCursor(Math.min(n - 1, Math.max(0, to)))
    },
    addresses(list) {
      return addressText(list)
    },
    fromText(m) {
      return this.showTo ? addressText(m.to) : addressText(m.from)
    },
    dateText(iso) {
      return listDate(iso, this.display, this.$t.tag)
    },
    dateTitle(iso) {
      return listDateTitle(iso, this.display, this.$t.tag)
    },
    size(n) {
      return sizeText(n, { t: this.$t, locale: this.$t.tag })
    },
    indent(m) {
      return m.depth ? { paddingLeft: Math.min(m.depth, 12) * 14 + 'px' } : null
    }
  }
}
</script>

<style lang="stylus" scoped>
.message-list
  display flex
  flex-direction column
  min-height 0
  flex 1
  background var(--bm-background)
  color var(--bm-text)

.head, .row
  display grid
  grid-template-columns var(--list-columns)
  align-items center
  gap 8px
  padding 0 8px

// The smaller header text is set on the cells, not the grid: the column
// widths are in em, so a smaller grid font would narrow the header's
// columns and move them off the rows' columns.
.head
  height 30px
  color var(--bm-muted)
  border-bottom 1px solid var(--bm-border)
  .cell
    font-size 0.85em

.rows
  flex 1
  min-height 0

// BmVirtualList colors selected and active rows and outlines the cursor row
// whenever it has focus. Here checked rows look like the others, the row of
// the last opened message (active: the cursor and scroll position on the
// way back) has no marker, and the focus row is outlined only for keyboard
// focus (:focus-visible).
.rows :deep(.bm-virtual-list__row--selected),
.rows :deep(.bm-virtual-list__row--active)
  background transparent
  color inherit
.rows :deep(.bm-virtual-list__row--alt)
  background var(--bm-alt-row)
.rows :deep(.bm-virtual-list__row--cursor)
  outline none
.rows:focus-visible :deep(.bm-virtual-list__row--cursor)
  outline 2px solid var(--bm-focus)
  outline-offset -2px

.row
  height 28px
  cursor pointer
  user-select none
  color var(--bm-text)
  background var(--bm-background)
  &.alt
    background var(--bm-alt-row)
  &.unseen
    font-weight 600

.cell
  overflow hidden
  text-overflow ellipsis
  white-space nowrap
  min-width 0

.col-flags
  display flex
  gap 4px
  font-family monospace
  font-weight 600
  color var(--bm-muted)

.marker
  cursor help

// A folder heading in grouped results (search in all folders).
.group-row
  display flex
  align-items center
  gap 6px
  font-weight 600
  color var(--bm-text)
  background var(--bm-list-header)
  border-bottom 1px solid var(--bm-border)
  cursor default
  .group-name
    overflow hidden
    text-overflow ellipsis
    white-space nowrap

.col-date, .col-size
  text-align right
  font-variant-numeric tabular-nums

.subject
  display block
  overflow hidden
  text-overflow ellipsis
  color inherit
  text-decoration none
  &:hover
    text-decoration underline
  &:focus-visible
    outline 2px solid var(--bm-focus)
    outline-offset -2px

// Column headers sort: the kit's bare sort header (header text, an arrow
// beside the sorted column), like a table header, not a button. It has no
// side padding, so each header's text lines up with its column's text
// (right-aligned columns on the right: test/e2e/mail-list.spec.js).
.head .sort-head
  max-width 100%

.col-check
  display flex
  align-items center

// The checkbox labels are for screen readers only.
.check :deep(.bm-checkbox__label)
  position absolute
  width 1px
  height 1px
  overflow hidden
  clip-path inset(50%)
  white-space nowrap

// Phones: two lines per row. Line 1: checkbox, sender, markers, date.
// Line 2: the subject at full width. No column header, size or priority.
.narrow
  .head
    display none
  .row
    height 50px
    grid-template-columns 1.6em minmax(0, 1fr) auto auto
    grid-template-areas "check from flags date" "check subject subject subject"
    grid-template-rows 1fr 1fr
    column-gap 8px
    row-gap 0
    padding 2px 8px
  .row .col-check
    grid-area check
  .row .col-from
    grid-area from
  .row:not(:has(.col-from)) .col-to
    grid-area from
  .row:has(.col-from) .col-to, .row .col-size, .row .col-priority
    display none
  .row .col-flags
    grid-area flags
    font-weight normal
  .row .col-date
    grid-area date
    font-weight normal
    color var(--bm-muted)
    font-size 0.85em
  .row .col-subject
    grid-area subject
    font-weight inherit
  .row .subject
    padding-left 0 !important
</style>
