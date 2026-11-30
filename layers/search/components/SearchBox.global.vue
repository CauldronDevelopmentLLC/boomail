<template lang="pug">
.search-box(role="search")
  bm-input.search-box__input(
    v-model="q"
    type="search"
    icon="search"
    name="search-box"
    hide-label
    clearable
    :label="results ? $t('search.boxResults') : $t('search.boxLabel', { folder: folderName })"
    :placeholder="results ? $t('search.boxResults') : $t('search.box', { folder: folderName })"
    :maxlength="1000"
    @enter="now"
  )
  //- In search results the search form is on the page already.
  bm-button(
    v-if="!results"
    icon="search"
    :title="$t('search.advanced')"
    @click="advanced"
  )
</template>

<script>
import { href } from '#shared/routes.js'

// Wait after the last keystroke before filtering, so typing a word sends one
// search, not one per letter.
export const FILTER_DELAY = 300

// The search box in the message list toolbar (a listTool). Typing filters
// the open folder's list as you type: it emits filter(text) after a short
// pause, and the list asks the server for the folder's messages whose
// Subject, From or To contains the text, across every page. An empty box
// shows the whole folder again at once; Enter filters without waiting.
// The magnifying glass button next to it opens the advanced search page.
export default {
  name: 'SearchBox',
  props: {
    // the open folder; the URL's folder or INBOX when empty
    folder: { type: String, default: '' },
    // the list's current filter text, so the box shows it again on return
    filter: { type: String, default: '' },
    // the list shows search results: the box narrows them down
    results: { type: Boolean, default: false }
  },
  emits: ['filter'],
  data() {
    return { q: this.filter }
  },
  computed: {
    target() {
      if (this.folder) return this.folder
      const f = this.$route?.query?.folder
      return typeof f === 'string' && f ? f : 'INBOX'
    },
    // Last part of the path, for the placeholder: INBOX.Lists.FSB -> FSB.
    folderName() {
      return this.target.split(/[./]/).filter(Boolean).pop() || this.target
    }
  },
  watch: {
    q() {
      this.schedule()
    },
    // Another folder: drop the pending text and show that folder's filter.
    folder() {
      this.cancel()
      this.q = this.filter
    },
    // The list cleared or changed its filter itself (a click on the folder
    // in the folder pane clears it): show that, dropping pending text.
    filter(f) {
      if (f === this.text()) return
      this.cancel()
      this.q = f
    }
  },
  beforeUnmount() {
    this.cancel()
  },
  methods: {
    text() {
      return this.q.trim().slice(0, 1000)
    },
    cancel() {
      clearTimeout(this.timer)
      this.timer = null
    },
    schedule() {
      this.cancel()
      if (!this.text()) return this.now()
      this.timer = setTimeout(() => this.now(), FILTER_DELAY)
    },
    // Filter now with the box's text, unless the list already shows it.
    now() {
      this.cancel()
      const q = this.text()
      if (q !== this.filter) this.$emit('filter', q)
    },
    advanced() {
      const q = this.text()
      this.$router.push(href('search', { folder: this.target, q: q || undefined }))
    }
  }
}
</script>

<style lang="stylus" scoped>
// Compact in the toolbar; grows into spare width.
.search-box
  display flex
  align-items center
  gap 2px
  flex 1 1 14em
  min-width 10em
  max-width 28em

.search-box__input
  flex 1
  min-width 0

// Phones: narrower still, so the list toolbar fits on one 390 px line.
@media (max-width: 699.98px)
  .search-box
    min-width 6em
</style>
