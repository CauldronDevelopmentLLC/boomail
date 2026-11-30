<template lang="pug">
section.list-pane(:aria-label="label")
  mail-list-toolbar(
    :folder="folder"
    :folders="folders"
    :results="!!source"
    :selected-count="st.selected.length"
    :in-trash="!source && info?.role === 'trash'"
    :busy="busy"
    :filter="st.filter"

    @act="act"
    @filter="setFilter"
    @download="download"
  )
  .state(v-if="loading && !st.messages.length")
    bm-spinner
  .state(v-else-if="error")
    bm-empty-state(icon="error" :title="$t('mail.list.loadFailed')" :text="error")
      template(#actions)
        bm-button(icon="refresh" :label="$t('mail.list.refresh')" @click="load")
  mail-message-list(
    v-else
    ref="list"
    :messages="st.messages"
    :folder="folder"
    :item-key="itemKey"
    :grouped="!!source?.grouped"
    :folder-name="folderName"
    :sortable="!source"
    :empty-text="source?.emptyText || ''"
    :sort="sort"
    :dir="dir"
    :columns="columns"
    :filter="st.filter"
    :selected="st.selected"
    :active="st.focus"
    :display="display"
    :label="label"
    :show-to="!source && showTo"
    :drafts="!source && isDrafts"
    @update:selected="st.selected = $event"
    @open="open"
    @link="remember"
    @sort="sortBy"
  )
  .list-foot
    //- A second toggle-all by the pager, as in SquirrelMail; in sync with the header's.
    bm-checkbox.select-all(
      :title="$t('mail.list.selectAll')"
      v-if="st.messages.length"
      :model-value="allChecked"
      :indeterminate="st.selected.length > 0 && !allChecked"
      :label="$t('mail.list.selectAll')"
      @update:model-value="selectAll"
    )
    mail-list-pager.pager(
      :page="st.page"
      :size="size"
      :total="st.total"
      @page="goPage"
      @size="setSize"
    )
</template>

<script>
import { folders as folderStore } from '#layers/core/stores/folders.js'
import { EXPORT_MAX, EXPORT_MAX_BYTES } from '#shared/api/mail.js'
import MailListToolbar from './MailListToolbar.vue'
import MailMessageList from './MailMessageList.vue'
import MailListPager from './MailListPager.vue'
import { listColumns, isThreaded } from '../../lib/list/format.js'
import { listFor, requestKey, isFresh, setListReloader, applyMoves } from '../../stores/list.js'
import { LIST_OWNER, MAX_SELECTION, publish, unpublish, onPageEvent, pageRef } from '../../lib/page-context.js'

// The list state's key: the folder, or the source's id (never a folder path).
const stateKey = (source, folder) => (source ? `\u0002${source.id}` : folder)
// A source row's key: folder and uid.
const rowKey = (folder, uid) => `${folder}\u0000${uid}`
// The download's file name; the server's Content-Disposition is not seen
// when the file is saved from a blob.
const two = n => String(n).padStart(2, '0')
const exportName = (d = new Date()) => `boomail-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}.mbox.gz`

// The message list for one folder, or for rows from a source (search
// results, lent to other layers as the 'message-list' view). Its page, rows,
// selection, scroll position and last opened row live in the mail list
// store, so coming back from the message view shows the same list (no
// reload while it is fresh) with the row of the message just read focused.
// The pager's page size is the user's default (display.pageSize).
//
// source: { id, label, grouped, emptyText, load({ page, size, filter, fresh }) ->
//   { total, messages } } where every message has its folder. Its rows can
// come from many folders: they are keyed by folder and uid, grouped under
// folder headings when grouped, and the toolbar's actions run per folder.
// The quick filter box filters the source (load's filter). fresh asks the
// source to search again rather than reuse kept matches (after an action).
// The column headers do not sort.
// Emits open(uid) for a folder, open({ folder, uid }) for a source, and
// changed() when folder counts may have moved.
//
// For the AI pane it publishes { view, folder, selection } to
// this.$pageContext (when there is one): view 'list' for a folder, 'search'
// for a source (folder: the source's optional folder, else ''), and the
// selected rows as { folder, uid, uidValidity? }. When the pane accepts
// moves (movesAccepted), the list drops the moved rows and loads again.
export default {
  name: 'MailListPane',
  components: { MailListToolbar, MailMessageList, MailListPager },
  props: {
    folder: { type: String, default: '' },
    folders: { type: Array, default: () => [] },
    source: { type: Object, default: null }
  },
  emits: ['open', 'changed'],
  data() {
    return { st: listFor(stateKey(this.source, this.folder)), loading: false, busy: false, error: '', seq: 0 }
  },
  computed: {
    listPrefs() {
      return this.$prefs.get('list')
    },
    display() {
      return this.$prefs.get('display')
    },
    sort() {
      return this.listPrefs.sort.field
    },
    dir() {
      return this.listPrefs.sort.dir
    },
    threaded() {
      return isThreaded(this.listPrefs, this.folder)
    },
    columns() {
      return listColumns(this.listPrefs)
    },
    itemKey() {
      return this.source ? 'key' : 'uid'
    },
    size() {
      return Math.min(1000, Math.max(10, this.display.pageSize || 50))
    },
    key() {
      return requestKey({ sort: this.sort, dir: this.dir, thread: this.threaded, page: this.st.page, size: this.size, q: this.st.filter })
    },
    info() {
      if (this.source) return null
      return this.folders.find(f => f.path === this.folder) || folderStore.byPath(this.folder)
    },
    counts() {
      return this.info ? { total: this.info.total, unseen: this.info.unseen } : null
    },
    isDrafts() {
      return this.info?.role === 'drafts'
    },
    allChecked() {
      const m = this.st.messages
      return m.length > 0 && m.every(x => this.st.selected.includes(x[this.itemKey]))
    },
    showTo() {
      const role = this.info?.role
      return role === 'sent' || role === 'drafts'
    },

    label() {
      if (this.source) return this.source.label
      return this.$t('mail.list.label', { folder: this.info ? this.info.name : this.folder })
    },
    // This list's part of the page context.
    pagePart() {
      const st = this.st
      const selection = []
      if (this.source) {
        const rows = new Map(st.messages.map(m => [m.key, m]))
        for (const k of st.selected) {
          const m = rows.get(k)
          if (m) selection.push(pageRef(m.folder, m.uid, m.uidValidity))
        }
      } else {
        for (const u of st.selected) selection.push(pageRef(this.folder, u, st.uidValidity))
      }
      return {
        view: this.source ? 'search' : 'list',
        folder: this.source ? (typeof this.source.folder === 'string' ? this.source.folder : '') : this.folder,
        selection: selection.slice(0, MAX_SELECTION)
      }
    }
  },
  watch: {
    folder(to, from) {
      if (this.source) return
      this.saveScroll(from)
      this.st = listFor(to)
      this.error = ''
      this.show()
    },
    // A new search: its own list state.
    'source.id'(to, from) {
      if (!this.source) return
      this.saveScroll(stateKey({ id: from }))
      this.st = listFor(stateKey(this.source))
      this.error = ''
      this.show()
    },
    // While the list shows, it follows the folder itself (actions, events),
    // so new counts match its rows.
    counts(c) {
      if (c && !this.loading) this.st.counts = { ...c }
    },
    sort: 'reload',
    dir: 'reload',
    threaded: 'reload',
    pagePart: {
      handler(part) { publish(this, LIST_OWNER, part) },
      immediate: true
    }
  },
  mounted() {
    this.offMoves = onPageEvent(this, 'movesAccepted', e => this.movesAccepted(e.moves))
    if (this.source) {
      this.show(this.returnedFrom())
      return
    }
    this.offs = [
      this.$events.on('new', e => { if (e.folder === this.folder) this.load() }),
      this.$events.on('expunged', e => { if (e.folder === this.folder) this.dropRows(e.uids) })
    ]
    // The top bar's check for new mail and a click on the open folder reload this
    // list fresh, whatever the cache says.
    this.offReloader = setListReloader(folder => (!folder || folder === this.folder) ? this.load() : null)
    this.show(this.returnedFrom())
  },
  beforeUnmount() {
    this.offMoves?.()
    unpublish(this, LIST_OWNER)
    this.offReloader?.()
    this.saveScroll(stateKey(this.source, this.folder))
    for (const off of this.offs || []) off()
  },
  methods: {
    // The message uid we came back from with browser Back, if any.
    returnedFrom() {
      const fwd = typeof window !== 'undefined' ? window.history.state?.forward : null
      if (typeof fwd !== 'string') return null
      try {
        const u = new URL(fwd, 'http://x')
        if (!u.pathname.endsWith('/message')) return null
        const folder = u.searchParams.get('folder')
        if (!this.source && folder !== this.folder) return null
        const uid = Number(u.searchParams.get('uid'))
        if (!Number.isInteger(uid) || uid <= 0) return null
        return this.source ? rowKey(folder, uid) : uid
      } catch {
        return null
      }
    },
    // Show the cached rows when fresh, else load; then restore the scroll
    // position and focus the last opened row.
    async show(back = null) {
      const st = this.st
      if (back) st.focus = back
      this.markRead(st)
      if (!isFresh(st, this.key, this.counts)) await this.load()
      await this.$nextTick()
      this.restore(st)
    },
    // Reading an unread message drops the folder's unseen count by one. When
    // that is the only change, mark the row read instead of reloading.
    markRead(st) {
      if (this.source) return
      const row = st.focus && st.messages.find(m => m.uid === st.focus)
      const c = this.counts
      if (!row || row.flags.seen || !c || !st.counts) return
      if (c.total === st.counts.total && c.unseen === st.counts.unseen - 1) {
        st.messages = st.messages.map(m => m === row ? { ...m, flags: { ...m.flags, seen: true } } : m)
        st.counts = { ...c }
      }
    },
    listEl() {
      const vl = this.$refs.list?.$refs?.vlist
      return vl?.$el || null
    },
    saveScroll(key) {
      const el = this.listEl()
      if (el && key) listFor(key).scrollTop = el.scrollTop
    },
    restore(st) {
      if (st !== this.st) return
      const vl = this.$refs.list?.$refs?.vlist
      const el = vl?.$el
      if (!el) return
      el.scrollTop = st.scrollTop
      if (st.focus && st.messages.some(m => m[this.itemKey] === st.focus)) {
        vl.scrollToKey?.(st.focus)
        el.focus?.({ preventScroll: true })
      }
    },
    reload() {
      this.st.page = 1
      this.st.scrollTop = 0
      this.load()
    },
    async fetchRows(q) {
      if (!this.source) return this.$api.mail.list(q)
      const fresh = !!this.st.fresh
      this.st.fresh = false
      const r = await this.source.load({ page: q.page, size: q.size, filter: q.q, fresh })
      return { ...r, uidValidity: null, messages: r.messages.map(m => ({ ...m, key: rowKey(m.folder, m.uid) })) }
    },
    async load() {
      const seq = ++this.seq
      const st = this.st
      const q = { folder: this.folder, sort: this.sort, dir: this.dir, page: st.page, size: this.size, thread: this.threaded, q: st.filter }
      this.loading = true
      this.error = ''
      try {
        const r = await this.fetchRows(q)
        if (seq !== this.seq) return
        const pages = Math.max(1, Math.ceil(r.total / this.size))
        if (st.page > pages) {
          st.page = pages
          return this.load()
        }
        st.messages = r.messages
        st.total = r.total
        st.uidValidity = r.uidValidity
        st.key = requestKey({ ...q, page: st.page })
        st.counts = this.counts
        st.loadedAt = Date.now()
        st.stale = false
        const have = new Set(r.messages.map(m => m[this.itemKey]))
        st.selected = st.selected.filter(u => have.has(u))
      } catch (err) {
        if (seq !== this.seq) return
        this.error = this.$t.error(err)
      } finally {
        if (seq === this.seq) this.loading = false
      }
    },
    // The AI pane moved messages (they already ran): drop the moved rows,
    // let every touched folder reload on its next visit, and load this list
    // again when it shows any of them.
    movesAccepted(moves) {
      if (!Array.isArray(moves) || !moves.length) return
      applyMoves(moves)
      if (this.source) {
        this.dropRows(moves.map(m => rowKey(m.folder, m.uid)))
        this.st.fresh = true
        this.load()
      } else if (moves.some(m => m.folder === this.folder || m.target === this.folder)) {
        this.load()
      }
      this.$emit('changed')
    },
    // Before leaving for the message view: the row to focus on return.
    remember(key) {
      this.st.focus = key
      this.saveScroll(stateKey(this.source, this.folder))
    },
    open(key) {
      this.remember(key)
      if (!this.source) return this.$emit('open', key)
      const row = this.st.messages.find(m => m.key === key)
      if (row) this.$emit('open', { folder: row.folder, uid: row.uid })
    },
    goPage(n) {
      this.st.page = n
      this.st.selected = []
      this.st.scrollTop = 0
      this.load()
    },
    // The search box's quick filter: the server searches the whole folder
    // (Subject, From, To) and the list pages through the matches. Responses
    // to earlier text are dropped by load's sequence number.
    setFilter(text) {
      const f = String(text || '').trim().slice(0, 1000)
      if (f === this.st.filter) return
      this.st.filter = f
      this.st.selected = []
      this.reload()
    },
    // The pager's page size is the user's default from now on.
    async setSize(n) {
      const size = Math.min(1000, Math.max(10, Number(n) || 50))
      this.st.page = 1
      this.st.selected = []
      try {
        await this.$prefs.set('display', { ...this.display, pageSize: size })
      } catch (err) {
        this.$toast(this.$t('mail.list.actionFailed', { message: this.$t.error(err) }), { kind: 'error' })
      }
      this.load()
    },
    async setSort(field) {
      await this.$prefs.set('list', { ...this.listPrefs, sort: { field, dir: this.dir } })
    },
    // A column header: sort by its field, or reverse when it already is.
    sortBy(field) {
      return field === this.sort ? this.setDir(this.dir === 'asc' ? 'desc' : 'asc') : this.setSort(field)
    },
    async setDir(dir) {
      await this.$prefs.set('list', { ...this.listPrefs, sort: { field: this.sort, dir } })
    },
    // keys: uids in a folder, row keys for a source.
    dropRows(keys) {
      const st = this.st
      const gone = new Set(keys)
      const before = st.messages.length
      st.messages = st.messages.filter(m => !gone.has(m[this.itemKey]))
      st.selected = st.selected.filter(u => !gone.has(u))
      st.total = Math.max(0, st.total - (before - st.messages.length))
    },
    selectAll(on) {
      this.st.selected = on ? this.st.messages.map(m => m[this.itemKey]) : []
    },
    folderName(path) {
      return this.folders.find(f => f.path === path)?.name || folderStore.byPath(path)?.name || path
    },
    async act(action, target) {
      if (this.source) return this.actOnRows(action, target)
      const uids = [...this.st.selected]
      if (!uids.length) return
      this.busy = true
      try {
        const r = await this.$api.mail.actions({
          folder: this.folder, uids, action, target, sort: this.sort, dir: this.dir, thread: this.threaded
        })
        if (action === 'move' || action === 'delete') {
          this.dropRows(uids)
          const key = action === 'move' ? 'mail.list.moved' : this.info?.role === 'trash' ? 'mail.list.removed' : 'mail.list.deleted'
          const msg = this.$t(r.count === 1 ? `${key}.one` : key, { n: r.count, folder: this.folderName(target) })
          this.$toast(msg, { kind: 'success' })
        } else {
          this.applyFlags(uids, action)
        }
        this.$emit('changed')
        if (action === 'move' || action === 'delete') this.load()
      } catch (err) {
        this.$toast(this.$t('mail.list.actionFailed', { message: this.$t.error(err) }), { kind: 'error' })
        if (err?.code === 'UIDVALIDITY_CHANGED') this.reload()
      } finally {
        this.busy = false
      }
    },
    // The checked rows, in list order, grouped by folder.
    selectedByFolder() {
      const keys = new Set(this.st.selected)
      const byFolder = new Map()
      for (const m of this.st.messages) {
        if (!keys.has(m[this.itemKey])) continue
        const folder = this.source ? m.folder : this.folder
        if (!byFolder.has(folder)) byFolder.set(folder, [])
        byFolder.get(folder).push(m.uid)
      }
      return [...byFolder].map(([folder, uids]) => ({ folder, uids }))
    },
    // Saves the checked messages as one gzipped mbox file.
    async download() {
      const folders = this.selectedByFolder()
      if (!folders.length) return
      this.busy = true
      this.$toast(this.$t('mail.list.downloading'))
      try {
        const blob = await this.$api.mail.export({ folders })
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = exportName()
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      } catch (err) {
        const message = err?.code === 'TOO_LARGE'
          ? this.$t('mail.list.downloadTooLarge', { n: EXPORT_MAX, mb: EXPORT_MAX_BYTES / (1024 * 1024) })
          : this.$t.error(err)
        this.$toast(this.$t('mail.list.downloadFailed', { message }), { kind: 'error' })
      } finally {
        this.busy = false
      }
    },
    applyFlags(keys, action) {
      const set = new Set(keys)
      const change = { seen: ['seen', true], unseen: ['seen', false] }[action]
      this.st.messages = this.st.messages.map(m => set.has(m[this.itemKey]) ? { ...m, flags: { ...m.flags, [change[0]]: change[1] } } : m)
    },
    // A source's rows can come from many folders: one request per folder.
    // A move to a row's own folder leaves that row alone. Then the source
    // searches again (fresh), so the rows and counts are right.
    async actOnRows(action, target) {
      const keys = [...this.st.selected]
      if (!keys.length) return
      const byFolder = new Map()
      for (const m of this.st.messages) {
        if (!keys.includes(m.key) || (action === 'move' && m.folder === target)) continue
        if (!byFolder.has(m.folder)) byFolder.set(m.folder, [])
        byFolder.get(m.folder).push(m.uid)
      }
      this.busy = true
      let count = 0
      const done = []
      try {
        for (const [folder, uids] of byFolder) {
          const r = await this.$api.mail.actions({ folder, uids, action, target })
          count += r.count
          done.push(...uids.map(u => rowKey(folder, u)))
        }
      } catch (err) {
        this.$toast(this.$t('mail.list.actionFailed', { message: this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.busy = false
      }
      if (!done.length) return
      if (action === 'move' || action === 'delete') {
        this.dropRows(done)
        const key = action === 'move' ? 'mail.list.moved' : 'mail.list.deleted'
        this.$toast(this.$t(count === 1 ? `${key}.one` : key, { n: count, folder: this.folderName(target) }), { kind: 'success' })
        this.st.fresh = true
        this.load()
      } else {
        this.applyFlags(done, action)
      }
      this.$emit('changed')
    }
  }
}
</script>

<style lang="stylus" scoped>
.list-pane
  display flex
  flex-direction column
  height 100%
  min-height 0
  background var(--bm-background)

// The bottom toggle-all sits left of the pager, on the pager's bar.
.list-foot
  display flex
  align-items center
  border-top 1px solid var(--bm-border)
  background var(--bm-list-header)
  .select-all
    padding 0 4px 0 8px
  .pager
    flex 1
    min-width 0
    border-top none

// Phones: the bottom bar is one line, so Select all is just its checkbox
// (the name stays for screen readers and as the tooltip).
@media (max-width: 699.98px)
  .list-foot .select-all
    padding 0 0 0 4px
    :deep(.bm-checkbox__label)
      position absolute
      width 1px
      height 1px
      margin -1px
      overflow hidden
      clip rect(0, 0, 0, 0)
      white-space nowrap

.state
  flex 1
  display flex
  align-items center
  justify-content center
</style>
