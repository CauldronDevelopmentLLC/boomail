<template lang="pug">
.with-page
  h1.with-page__title {{ $t('search.withTitle') }}
  //- Enter searches; the field's own @enter does it, so the form only stops
  //- the browser's submit.
  form.with-page__form(role="search" @submit.prevent)
    bm-input(
      ref="who"
      v-model="text"
      name="who"
      icon="history"
      hide-label
      :label="$t('search.who')"
      :title="$t('search.who')"
      :placeholder="$t('search.whoPlaceholder')"
      :maxlength="320"
      :error="whoError"
      @enter="submit"
    )
  .with-page__status(v-if="loading && !result")
    bm-spinner(:label="$t('search.searching')")
  bm-empty-state(v-else-if="error && !whoError" icon="error" :title="$t('search.failed')" :text="$t.error(error)")
  bm-empty-state(v-else-if="!who" icon="history" :title="$t('search.withStart')" :text="$t('search.withStartText')")
  bm-empty-state(v-else-if="result && result.total === 0" icon="empty" :title="$t('search.none')" :text="$t('search.withNone', { who: result.who })")
  template(v-else-if="result")
    p.with-page__note(v-if="result.limited" role="status") {{ $t('search.limited') }}
    p.with-page__note(v-if="result.failed.length" role="status") {{ $t('search.failedFolders', { folders: result.failed.join(', ') }) }}
    search-results(:result="result" :folders="folders" :busy="loading" @open="open" @page="goPage")
</template>

<script>
import { href } from '#shared/routes.js'
import SearchResults from '../components/SearchResults.vue'

// All mail with one address or domain, sent and received, from every folder,
// newest first (GET /api/search/with). The address is in the URL (?who=), so
// coming back from a message shows the list again; the server keeps the
// rows a minute, so that is quick.
export default {
  name: 'WithPage',
  components: { SearchResults },
  data() {
    return { text: '', result: null, loading: false, error: null, folders: [], ctl: null }
  },
  computed: {
    who() {
      return typeof this.$route.query.who === 'string' ? this.$route.query.who.trim() : ''
    },
    routePage() {
      const n = Number(this.$route.query.page)
      return Number.isInteger(n) && n >= 1 ? n : 1
    },
    // An address the server cannot read shows at the field.
    whoError() {
      return this.error?.field === 'who' ? this.$t('search.whoInvalid') : ''
    },

    pageSize() {
      return this.$prefs.get('display').pageSize
    }
  },
  watch: {
    '$route.query': {
      immediate: true,
      handler() {
        this.text = this.who
        if (this.who) this.load()
        else { this.result = null; this.error = null }
      }
    }
  },
  mounted() {
    this.loadFolders()
    if (!this.who) this.$nextTick(() => this.$refs.who?.focus?.())
  },
  beforeUnmount() {
    this.ctl?.abort()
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
      this.ctl?.abort()
      const ctl = this.ctl = new AbortController()
      this.loading = true
      this.error = null
      try {
        const r = await this.$api.search.with({ who: this.who, page: this.routePage, size: this.pageSize }, { signal: ctl.signal })
        if (ctl.signal.aborted) return
        this.result = r
        if (r.total > 0 && !r.messages.length && r.page > 1) this.goPage(Math.ceil(r.total / r.size), true)
      } catch (err) {
        if (ctl.signal.aborted || err?.name === 'AbortError') return
        this.result = null
        this.error = err
      } finally {
        if (this.ctl === ctl) { this.loading = false; this.ctl = null }
      }
    },
    submit() {
      const w = this.text.trim()
      if (!w) return
      if (w === this.who && this.routePage === 1) return this.load()
      this.go(w)
    },
    go(who) {
      this.$router.push(href('correspondence', { who }))
    },
    goPage(page, replace = false) {
      const to = href('correspondence', { who: this.who, page: page > 1 ? page : undefined })
      replace ? this.$router.replace(to) : this.$router.push(to)
    },
    open(row) {
      this.$router.push(href('message', { folder: row.folder, uid: row.uid }))
    }
  }
}
</script>

<style lang="stylus" scoped>
.with-page
  display flex
  flex-direction column
  gap 12px
  height 100%
  min-height 0
  padding 12px 16px
  background var(--bm-background)
  color var(--bm-text)

.with-page__title
  margin 0
  font-size 1.25rem

.with-page__form
  max-width 40rem

.with-page__status
  display flex
  justify-content center
  padding 24px

.with-page__note
  margin 0
  color var(--bm-muted)

@media (max-width: 699.98px)
  .with-page
    gap 8px
    padding 4px

</style>
