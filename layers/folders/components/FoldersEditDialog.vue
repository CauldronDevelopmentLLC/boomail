<template lang="pug">
bm-dialog(:open="open" :title="title" :icon="folder ? 'rename' : 'createFolder'" size="sm" @close="close")
  .folders-edit
    bm-input(
      ref="name" v-model="name"
      :label="$t('folders.name')" :error="error" :maxlength="200" required
      @enter="save"
    )
    bm-select(v-model="parent" :label="$t('folders.parent')" :options="parentOptions" :error="parentError")
  template(#actions)
    bm-button(icon="cancel" :label="$t('folders.cancel')" :disabled="busy" @click="close")
    bm-button(icon="save" :label="$t('folders.save')" :busy="busy" @click="save")
</template>

<script>
import { defaultParent, joinPath, nameProblem, parentChoices } from '../lib/tree.js'

const PROBLEMS = { empty: 'folders.nameEmpty', delimiter: 'folders.nameDelimiter', dots: 'folders.nameDots' }

// Create a folder (folder is null) or rename and move one.
export default {
  props: {
    open: { type: Boolean, required: true },
    folder: { type: Object, default: null },
    folders: { type: Array, required: true },
    delimiter: { type: String, required: true }
  },
  emits: ['close', 'saved'],
  data() {
    return { name: '', parent: '', error: '', parentError: '', busy: false }
  },
  computed: {
    title() {
      return this.folder ? this.$t('folders.renameTitle', { name: this.folder.name }) : this.$t('folders.createTitle')
    },
    parentOptions() {
      return [
        { value: '', label: this.$t('folders.topLevel') },
        ...parentChoices(this.folders, this.folder, this.delimiter).map(f => ({ value: f.path, label: f.path }))
      ]
    }
  },
  watch: {
    open: { immediate: true, handler(v) { if (v) this.reset() } }
  },
  methods: {
    reset() {
      this.name = this.folder ? this.folder.name : ''
      this.parent = (this.folder ? this.folder.parent : defaultParent(this.folders, this.delimiter)) || ''
      this.error = ''
      this.parentError = ''
      this.busy = false
      this.$nextTick(() => this.$refs.name?.focus?.())
    },
    // The server checks the name like nameProblem; say it the same way.
    nameError(e) {
      const problem = e.code === 'BAD_REQUEST' && nameProblem(this.name, this.delimiter)
      return problem ? this.$t(PROBLEMS[problem], { d: this.delimiter }) : this.$t.error(e)
    },
    close() {
      if (!this.busy) this.$emit('close')
    },
    async save() {
      if (this.busy) return
      const problem = nameProblem(this.name, this.delimiter)
      this.error = problem ? this.$t(PROBLEMS[problem], { d: this.delimiter }) : ''
      this.parentError = ''
      if (problem) return
      const name = this.name.trim()
      const parent = this.parent || null
      this.busy = true
      try {
        let saved
        if (this.folder) {
          const r = await this.$api.folders.update({ path: this.folder.path, name, parent })
          saved = r.folder
          if (saved.path !== this.folder.path) {
            this.$toast(this.$t('folders.renamed', { from: this.folder.path, to: saved.path }), { kind: 'success' })
          }
        } else {
          saved = (await this.$api.folders.create({ parent, name })).folder
          this.$toast(this.$t('folders.created', { name: joinPath(parent, name, this.delimiter) }), { kind: 'success' })
        }
        this.busy = false
        this.$emit('saved', saved)
      } catch (e) {
        this.busy = false
        if (e.field === 'parent') this.parentError = e.code === 'BAD_REQUEST' ? this.$t('folders.moveIntoItself') : this.$t.error(e)
        else if (e.field === 'name' || e.code === 'FOLDER_EXISTS' || e.code === 'BAD_REQUEST') this.error = this.nameError(e)
        else this.$toast(e.code === 'FORBIDDEN' ? this.$t('folders.special') : this.$t.error(e), { kind: 'error' })
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.folders-edit
  display flex
  flex-direction column
  gap 0.75rem
  min-width 18rem
</style>
