<template lang="pug">
section.ai-memory-list
  h3 {{ $t('ai.options.contactsTitle') }}
  p.intro {{ $t('ai.options.contactsIntro') }}
  bm-spinner(v-if="loading" size="sm" :label="$t('ai.options.loading')")
  p.load-error(v-else-if="loadError" role="alert") {{ loadError }}
  bm-empty-state(
    v-else-if="!files.length"
    icon="identities"
    :title="$t('ai.options.contactsEmpty')"
    :text="$t('ai.options.contactsEmptyText')"
  )
  bm-table.notes-table(v-else)
    ul.notes(:aria-label="$t('ai.options.contactsList')")
      li.note.bm-table__row(v-for="f in files" :key="f.scope + ':' + f.key" :data-key="f.key")
        span.note-key {{ f.key }}
        span.note-scope {{ $t('ai.options.scope_' + f.scope) }}
        span.note-size {{ size(f.size) }}
        .row-actions
          bm-button.edit-note(
            icon="rename"
            :title="$t('ai.options.editTip', { key: f.key })"
            :disabled="!!busy"
            @click="edit(f)"
          )
          bm-button.delete-note(
            icon="delete"
            :title="$t('ai.options.deleteTip', { key: f.key })"
            :disabled="!!busy"
            @click="deleting = f"
          )

  bm-dialog(
    :open="!!editing"
    :title="editing ? $t('ai.options.editTitle', { key: editing.key }) : ''"
    icon="rename"
    size="lg"
    @close="closeEdit"
  )
    template(v-if="editing")
      bm-textarea.note-text(
        v-model="editText"
        :label="$t('ai.options.note')"
        :rows="10"
        :hint="$t('ai.options.size', { size: size(editSize), max: size(editing.max) })"
        :error="editError"
      )
    template(#actions)
      bm-button.cancel-note(icon="cancel" :label="$t('ai.options.cancel')" :disabled="busy === 'save'" @click="closeEdit")
      bm-button.save-note(icon="save" :label="$t('ai.options.save')" :busy="busy === 'save'" :disabled="!editing" @click="saveEdit")

  bm-dialog(
    :open="!!deleting"
    :title="$t('ai.options.deleteTitle')"
    icon="delete"
    size="sm"
    @close="deleting = null"
  )
    p.delete-text {{ $t('ai.options.deleteText', { key: deleting ? deleting.key : '' }) }}
    template(#actions)
      bm-button.keep-note(icon="cancel" :label="$t('ai.options.cancel')" @click="deleting = null")
      bm-button.confirm-delete(icon="delete" :label="$t('ai.options.delete')" :busy="busy === 'delete'" @click="confirmDelete")
</template>

<script>
import { byteSize, sizeText } from '../../lib/options/format.js'

// The notes the assistant keeps per sender (address) and per domain. Edit
// and Delete save at once; empty text deletes the file.
export default {
  name: 'OptionsAiMemoryList',
  data() {
    return {
      loading: true,
      loadError: '',
      files: [],
      editing: null, // { scope, key, max }
      editText: '',
      editError: '',
      deleting: null,
      busy: '' // 'open' | 'save' | 'delete'
    }
  },
  computed: {
    editSize() {
      return byteSize(this.editText)
    }
  },
  mounted() {
    this.load()
  },
  methods: {
    size(n) {
      return sizeText(this.$t, n)
    },
    async load() {
      this.loading = true
      this.loadError = ''
      try {
        const r = await this.$api.ai.listMemory()
        this.files = r.files.filter(f => f.scope === 'address' || f.scope === 'domain')
      } catch (err) {
        this.loadError = this.$t('ai.options.loadFailed', { message: this.$t.error(err) })
      } finally {
        this.loading = false
      }
    },
    async edit(f) {
      if (this.busy) return
      this.busy = 'open'
      try {
        const doc = await this.$api.ai.getMemory({ scope: f.scope, key: f.key })
        this.editing = { scope: f.scope, key: f.key, max: doc.max }
        this.editText = doc.text
        this.editError = ''
      } catch (err) {
        this.$toast(this.$t('ai.options.loadFailed', { message: this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.busy = ''
      }
    },
    closeEdit() {
      if (this.busy === 'save') return
      this.editing = null
      this.editText = ''
      this.editError = ''
    },
    async saveEdit() {
      const e = this.editing
      if (!e || this.busy) return
      if (this.editSize > e.max) {
        this.editError = this.$t('ai.options.tooLarge', { max: this.size(e.max) })
        return
      }
      this.busy = 'save'
      try {
        const doc = await this.$api.ai.putMemory({ scope: e.scope, key: e.key, text: this.editText })
        this.update(e, doc)
        this.busy = ''
        this.closeEdit()
        this.$toast(this.$t(doc.text ? 'ai.options.noteSaved' : 'ai.options.noteDeleted'), { kind: 'success' })
      } catch (err) {
        if (err?.code === 'TOO_LARGE') this.editError = this.$t('ai.options.tooLarge', { max: this.size(e.max) })
        else this.$toast(this.$t('ai.options.saveFailed', { message: this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.busy = ''
      }
    },
    async confirmDelete() {
      const f = this.deleting
      if (!f || this.busy) return
      this.busy = 'delete'
      try {
        await this.$api.ai.putMemory({ scope: f.scope, key: f.key, text: '' })
        this.update(f, null)
        this.deleting = null
        this.$toast(this.$t('ai.options.noteDeleted'), { kind: 'success' })
      } catch (err) {
        this.$toast(this.$t('ai.options.saveFailed', { message: this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.busy = ''
      }
    },
    // doc: the file after a save; null or empty text: it is gone.
    update(f, doc) {
      const same = x => x.scope === f.scope && x.key === f.key
      if (!doc || !doc.text) this.files = this.files.filter(x => !same(x))
      else this.files = this.files.map(x => (same(x) ? { ...x, size: doc.size, updatedAt: doc.updatedAt } : x))
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-memory-list
  max-width 560px

h3
  margin 24px 0 4px
  font-size 1em

.intro
  color var(--bm-muted)
  margin 0 0 8px

.notes
  list-style none
  margin 0
  padding 0

.note
  display flex
  align-items center
  gap 8px
  padding 2px 4px 2px 8px

.note-key
  flex 1 1 0
  min-width 0
  overflow hidden
  text-overflow ellipsis
  white-space nowrap

.note-scope, .note-size
  flex none
  color var(--bm-muted)
  font-size 0.9em

.row-actions
  flex none
  display flex
  gap 2px

.load-error
  color var(--bm-error)

.delete-text
  margin 0
  overflow-wrap anywhere
</style>
