<template lang="pug">
.search-results
  .search-results__bar(v-if="result && result.total > 0")
    span.search-results__range {{ $t('search.range', { first, last, total: result.total }) }}
    .search-results__pager
      bm-button(
        icon="previous"
        :title="$t('search.previous')" :disabled="!hasPrevious || busy"
        @click="$emit('page', result.page - 1)"
      )
      bm-button(
        icon="next"
        :title="$t('search.next')" :disabled="!hasNext || busy"
        @click="$emit('page', result.page + 1)"
      )
  .search-results__body
    bm-virtual-list(
      v-if="rows.length"
      :items="rows"
      item-key="key"
      :item-height="rowHeight"
      :selected="selected"
      :label="$t('search.results')"
      @update:selected="selected = $event"
      @open="openKey"
    )
      template(#default="{ item, selected: isSelected }")
        .search-row(:class="{ 'search-row--unseen': !item.flags.seen, 'search-row--selected': isSelected }" :style="gridStyle")
          template(v-for="col in cols" :key="col")
            span.search-row__flags(v-if="col === 'flags'")
              span.marker(v-if="item.flags.answered" :title="$t('search.answered')") {{ $t('search.answeredMark') }}
              span.marker(v-if="item.attachment" :title="$t('search.attachment')") +
            span.search-row__folder(v-else-if="col === 'folder'" :title="item.folder") {{ folderName(item.folder) }}
            span.search-row__dir(v-else-if="col === 'dir'" :title="$t(item.incoming ? 'search.received' : 'search.sent')" :aria-label="$t(item.incoming ? 'search.received' : 'search.sent')") {{ item.incoming ? '←' : '→' }}
            span.search-row__from(v-else-if="col === 'from'") {{ fromText(item) }}
            span.search-row__to(v-else-if="col === 'to'") {{ toText(item) }}
            span.search-row__subject(v-else-if="col === 'subject'")
              router-link.search-row__link(:to="messageHref(item)" @click.stop) {{ item.subject || $t('search.noSubject') }}
            span.search-row__date(v-else-if="col === 'date'" :title="dateTitle(item.date)") {{ dateText(item.date) }}
            span.search-row__size(v-else-if="col === 'size'") {{ sizeText(item.size) }}
</template>

<script>
import { href } from '#shared/routes.js'
import { addressText, formatDate, formatDateTitle, formatSize } from '../lib/format.js'

// The flags column shows the mail list's plain markers: A answered,
// + has an attachment. Unread rows are bold.
// Summary rows carry no priority, so that list column is left out here.
// Phones: every column shrinks to fit the screen (text ends in an
// ellipsis), so the subject stays on screen next to the folder.
// No Size column on a phone; the date keeps its full width.
const PHONE_WIDTHS = { dir: '1.2em', folder: 'minmax(0, 0.8fr)', flags: '1.2em', from: 'minmax(0, 1fr)', to: 'minmax(0, 1fr)', subject: 'minmax(0, 1.6fr)', date: 'max-content' }
const PHONE = '(max-width: 699.98px)'
const WIDTHS = { dir: '1.5em', folder: 'minmax(100px, 0.8fr)', flags: '40px', from: 'minmax(120px, 1fr)', to: 'minmax(120px, 1fr)', subject: 'minmax(160px, 3fr)', date: '120px', size: '72px' }

export default {
  name: 'SearchResults',
  props: {
    // a message list page (shared/api/mail.js page), an all-folders page
    // (shared/api/search.js all: no folder, each row has its own), or null
    result: { type: Object, default: null },
    // the folder tree, for folder names in the Folder column
    folders: { type: Array, default: () => [] },
    busy: { type: Boolean, default: false }
  },
  emits: ['open', 'page'],
  data() {
    return { selected: [], rowHeight: 32, phone: false }
  },
  computed: {
    display() {
      return this.$prefs.get('display')
    },
    // Every folder searched: rows come from many folders.
    allFolders() {
      return !!this.result && !this.result.folder
    },
    // Each row with its folder and a key unique across folders.
    rows() {
      const r = this.result
      if (!r) return []
      return r.messages.map(m => {
        const folder = m.folder || r.folder
        return { ...m, folder, key: `${folder}\u0000${m.uid}` }
      })
    },
    cols() {
      let cols = this.$prefs.get('list').columns.filter(c => c in WIDTHS && c !== 'folder' && c !== 'dir')
      if (!cols.length) cols = ['flags', 'from', 'subject', 'date', 'size']
      if (this.phone) cols = cols.filter(c => c in PHONE_WIDTHS)
      if (this.allFolders) cols = ['folder', ...cols]
      // The correspondence view: received or sent, first.
      return this.result?.messages?.some(m => typeof m.incoming === 'boolean') ? ['dir', ...cols] : cols
    },
    folderNames() {
      return new Map(this.folders.map(f => [f.path, f.name]))
    },
    gridStyle() {
      const w = this.phone ? PHONE_WIDTHS : WIDTHS
      return { gridTemplateColumns: this.cols.map(c => w[c]).join(' ') }
    },
    first() {
      return this.result ? (this.result.page - 1) * this.result.size + 1 : 0
    },
    last() {
      return this.result ? Math.min(this.result.total, this.first + this.result.messages.length - 1) : 0
    },
    hasPrevious() {
      return !!this.result && this.result.page > 1
    },
    hasNext() {
      return !!this.result && this.result.page * this.result.size < this.result.total
    }
  },
  watch: {
    result() {
      this.selected = []
    }
  },
  mounted() {
    const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(PHONE) : null
    if (!mq) return
    const on = () => { this.phone = mq.matches }
    on()
    mq.addEventListener?.('change', on)
    this.offPhone = () => mq.removeEventListener?.('change', on)
  },
  beforeUnmount() {
    this.offPhone?.()
  },
  methods: {
    fromText(item) {
      return addressText(item.from) || this.$t('search.noSender')
    },
    toText(item) {
      return addressText(item.to)
    },
    dateText(iso) {
      return formatDate(iso, this.display, this.$t.tag)
    },
    dateTitle(iso) {
      return formatDateTitle(iso, this.display, this.$t.tag)
    },
    // The message view. Following the subject link is the click that opens a result.
    messageHref(item) {
      return href('message', { folder: item.folder, uid: item.uid })
    },
    openKey(key) {
      const row = this.rows.find(r => r.key === key)
      if (row) this.$emit('open', { folder: row.folder, uid: row.uid })
    },
    folderName(path) {
      return this.folderNames.get(path) || path
    },
    sizeText(n) {
      return formatSize(n)
    }
  }
}
</script>

<style lang="stylus" scoped>
.search-results
  display flex
  flex-direction column
  min-height 0
  flex 1

.search-results__bar
  display flex
  align-items center
  justify-content space-between
  padding 4px 8px
  background var(--bm-list-header)
  color var(--bm-text)
  border-bottom 1px solid var(--bm-border)

.search-results__range
  font-variant-numeric tabular-nums
  color var(--bm-muted)

.search-results__pager
  display flex
  gap 4px

.search-results__body
  flex 1
  min-height 0
  display flex
  flex-direction column

.search-row
  display grid
  align-items center
  gap 8px
  height 100%
  padding 0 8px
  color var(--bm-text)
  white-space nowrap

  span
    overflow hidden
    text-overflow ellipsis

.search-row--unseen
  font-weight 600

.search-row--selected
  background var(--bm-accent)
  color var(--bm-on-accent)

.search-row__dir
  color var(--bm-muted)
  text-align center

.search-row__flags
  display flex
  gap 4px
  font-family monospace
  font-weight 600
  color var(--bm-muted)

.marker
  cursor help

.search-row__link
  color inherit
  text-decoration none
  &:hover
    text-decoration underline
  &:focus-visible
    outline 2px solid var(--bm-focus)

.search-row__date, .search-row__size
  text-align right
  font-variant-numeric tabular-nums
  color var(--bm-muted)

.search-row--selected .search-row__date, .search-row--selected .search-row__size, .search-row--selected .search-row__flags
  color inherit
</style>
