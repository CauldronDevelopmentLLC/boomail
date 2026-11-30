<template lang="pug">
form.search-form(role="search" @submit.prevent="submit")
  .search-form__query
    bm-input(
      ref="query"
      v-model="q"
      type="search"
      icon="search"
      name="q"
      :label="$t('search.query')"
      :placeholder="$t('search.placeholder')"
      :maxlength="1000"
      @enter="submit"
    )
  .search-form__where
    bm-select(v-model="where" name="where" :label="$t('search.where')" :options="whereOptions")
  .search-form__folder
    bm-select(v-model="folder" name="folder" icon="folder" :label="$t('search.folder')" :options="folderOptions")
  .search-form__go
    bm-button(type="submit" icon="search" :label="$t('search.submit')" :busy="busy" :disabled="!canSubmit")
</template>

<script>
import { WHERE } from '#shared/api/search.js'

export default {
  name: 'SearchForm',
  props: {
    // { folder, all, q, where } to start from; all (folder '') is every folder
    query: { type: Object, default: () => ({}) },
    // folders from GET /api/folders (shared/api/folders.js folder)
    folders: { type: Array, default: () => [] },
    busy: { type: Boolean, default: false }
  },
  emits: ['submit'],
  data() {
    return { q: '', where: 'all', folder: 'INBOX' }
  },
  computed: {
    whereOptions() {
      return WHERE.map(w => ({ value: w, label: this.$t(`search.where.${w}`) }))
    },
    // "All folders" first, as in SquirrelMail; its value is ''.
    folderOptions() {
      const list = this.folders.length
        ? this.folders
        : this.folder ? [{ path: this.folder, name: this.folder, level: 0, noSelect: false }] : []
      return [{ value: '', label: this.$t('search.allFolders') }, ...list.map(f => ({
        value: f.path,
        label: '\u00a0\u00a0'.repeat(f.level || 0) + f.name,
        disabled: !!f.noSelect
      }))]
    },
    canSubmit() {
      return this.q.trim().length > 0
    }
  },
  watch: {
    query: {
      immediate: true,
      handler(v) {
        this.q = v?.q || ''
        this.where = v?.where || 'all'
        this.folder = v?.all ? '' : v?.folder || 'INBOX'
      }
    }
  },
  methods: {
    submit() {
      if (!this.canSubmit) return
      this.$emit('submit', { folder: this.folder, all: !this.folder, q: this.q.trim(), where: this.where })
    },
    focus() {
      this.$refs.query?.focus?.()
    }
  }
}
</script>

<style lang="stylus" scoped>
.search-form
  display flex
  flex-wrap wrap
  align-items flex-end
  gap 8px

.search-form__query
  flex 3 1 260px

.search-form__where, .search-form__folder
  flex 1 1 160px

.search-form__go
  flex 0 0 auto

// Phones: one field per line, each label on its field's line in one
// column (the kit's phone layout).
@media (max-width: 699.98px)
  .search-form
    --bm-label-width 5.5rem
    gap 6px
  .search-form__query, .search-form__where, .search-form__folder
    flex 1 1 100%
</style>
