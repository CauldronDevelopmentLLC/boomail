<template lang="pug">
.search-page
  h1.search-page__title {{ $t('search.title') }}
  search-form.search-page__form(ref="form" :query="formQuery" :folders="folders" :busy="!listView && store.loading" @submit="submit")
  bm-empty-state(
    v-if="!query"
    icon="search"
    :title="$t('search.start')"
    :text="$t('search.startText')"
  )
  //- The results in the mail layer's message list: the same selection,
  //- actions, pager and quick filter as a folder; grouped by folder when
  //- every folder was searched.
  template(v-else-if="listView")
    p.search-page__failed(v-if="failed.length" role="status")
      | {{ $t('search.failedFolders', { folders: failed.join(', ') }) }}
    component.search-page__list(:is="listView" :source="source" :folders="folders" @open="open" @changed="changed")
  //- Without the mail layer: the search layer's own simple results.
  template(v-else)
    .search-page__status(v-if="store.loading && !store.result")
      bm-spinner(:label="$t('search.searching')")
    bm-empty-state(
      v-else-if="store.error"
      icon="error"
      :title="$t('search.failed')"
      :text="$t.error(store.error)"
    )
    bm-empty-state(
      v-else-if="store.result && store.result.total === 0"
      icon="empty"
      :title="$t('search.none')"
      :text="noneText"
    )
    template(v-else-if="store.result")
      p.search-page__failed(v-if="store.result.failed && store.result.failed.length" role="status")
        | {{ $t('search.failedFolders', { folders: store.result.failed.join(', ') }) }}
      search-results(:result="store.result" :folders="folders" :busy="store.loading" @open="open" @page="goPage")
</template>

<script>
import { href } from '#shared/routes.js'
import { folders as folderTree } from '#layers/core/stores/folders.js'
import { searchStore, runSearch, normalizeQuery, sameQuery, routeQuery } from '../stores/search.js'

// The search form and its results. With the mail layer the results are its
// message list (the 'message-list' view): selection, Move, Read, Unread,
// Delete, the pager and its page size, and the quick filter box, as in a
// folder. A search in all folders is grouped under folder headings, as in
// SquirrelMail. Without the mail layer, SearchResults shows a plain list.
export default {
  name: 'SearchPage',
  data() {
    return { store: searchStore, folders: [], failed: [] }
  },
  computed: {
    listView() {
      return this.$registry.view?.('message-list') || null
    },
    defaultFolder() {
      return this.folders.find(f => f.role === 'inbox')?.path || 'INBOX'
    },
    query() {
      return normalizeQuery(this.$route.query, this.defaultFolder)
    },
    formQuery() {
      if (this.query) return this.query
      const all = this.$route.query.all === '1'
      return { folder: all ? '' : this.$route.query.folder || this.defaultFolder, all, q: '', where: this.$route.query.where || 'all' }
    },
    noneText() {
      const q = this.query
      return q.all ? this.$t('search.noneTextAll', { q: q.q }) : this.$t('search.noneText', { folder: q.folder, q: q.q })
    },
    // The rows for the message list: one folder (search.search) or all of
    // them (search.all, grouped). A new query is a new id, so a new list.
    source() {
      const q = this.query
      if (!q) return null
      const api = this.$api
      return {
        id: JSON.stringify([q.all, q.folder, q.q, q.where]),
        label: this.$t('search.results'),
        grouped: q.all,
        emptyText: this.noneText,
        load: async ({ page, size, filter, fresh }) => {
          if (q.all) {
            const r = await api.search.all({ q: q.q, where: q.where, filter, fresh, page, size })
            this.failed = r.failed
            return r
          }
          const r = await api.search.search({ folder: q.folder, q: q.q, where: q.where, filter, page, size })
          this.failed = []
          return { total: r.total, messages: r.messages.map(m => ({ ...m, folder: r.folder })) }
        }
      }
    },
    pageSize() {
      return this.$prefs.get('display').pageSize
    },
    // The result page from the URL (plain results only); 1 when it is missing or bad.
    routePage() {
      const n = Number(this.$route.query.page)
      return Number.isInteger(n) && n >= 1 ? n : 1
    },
    // Changes whenever the search or its page in the URL changes.
    routeKey() {
      return this.query ? JSON.stringify([this.query.all, this.query.folder, this.query.q, this.query.where, this.routePage]) : ''
    }
  },
  watch: {
    routeKey(v, old) {
      if (v && v !== old && !this.listView) this.load()
    }
  },
  mounted() {
    this.loadFolders()
    if (this.listView) {
      if (!this.query) this.$nextTick(() => this.$refs.form?.focus())
      return
    }
    // Coming back from a message: the results for this URL are still there.
    if (this.query && sameQuery(this.query, this.store.query) && this.store.page === this.routePage &&
      (this.store.result || this.store.loading)) return
    if (this.query) this.load()
    else this.$nextTick(() => this.$refs.form?.focus())
  },
  methods: {
    async loadFolders() {
      try {
        this.folders = (await this.$api.folders.list({})).folders
      } catch {
        this.folders = []
      }
    },
    async load() {
      if (!this.query) return
      const r = await runSearch(this.$api, this.query, { page: this.routePage, size: this.pageSize })
      // A page past the end (an old link, or mail that went away): go to the last page.
      if (r && r.total > 0 && !r.messages.length && r.page > 1) {
        const last = Math.ceil(r.total / r.size)
        this.$router.replace(href('search', routeQuery(this.query, last)))
      }
      return r
    },
    submit(q) {
      if (sameQuery(normalizeQuery(q), this.query) && this.routePage === 1) {
        return this.listView ? this.$router.replace(href('search', routeQuery(this.query, 1))) : this.load()
      }
      this.$router.push(href('search', routeQuery(normalizeQuery(q), 1)))
    },
    goPage(page) {
      this.$router.push(href('search', routeQuery(this.query, page)))
    },
    // row: { folder, uid }.
    open(row) {
      this.$router.push(href('message', { folder: row.folder, uid: row.uid }))
    },
    // An action in the results moved or changed mail: new folder counts.
    changed() {
      if (folderTree.loaded) folderTree.load().catch(() => {})
      this.loadFolders()
    }
  }
}
</script>

<style lang="stylus" scoped>
.search-page
  display flex
  flex-direction column
  gap 12px
  box-sizing border-box
  height 100%
  min-height 0
  padding 12px 16px
  background var(--bm-background)
  color var(--bm-text)

.search-page__title
  margin 0
  font-size 1.25rem

// The message list fills the rest of the page.
.search-page__list
  flex 1
  min-height 0
  border 1px solid var(--bm-border)

.search-page__failed
  margin 0
  color var(--bm-muted)

.search-page__status
  display flex
  justify-content center
  padding 24px

// Phones: the page uses the whole width.
@media (max-width: 699.98px)
  .search-page
    gap 8px
    padding 4px
</style>
