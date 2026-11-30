<template lang="pug">
section.filter-editor
  p.intro {{ $t('filters.intro') }}

  .state(v-if="loading")
    bm-spinner(:label="$t('filters.loading')")

  bm-empty-state.load-error(v-else-if="loadError" icon="error" :title="$t('filters.loadFailed')" :text="loadError")
    template(#actions)
      bm-button(icon="refresh" :label="$t('filters.retry')" @click="load")

  section.read-only(v-else-if="readOnly")
    bm-empty-state(icon="lock" :title="$t('filters.readOnlyTitle')" :text="$t('filters.readOnlyText')")
    .replace
      bm-button.replace-start(icon="filters" :label="$t('filters.replace')" @click="confirming = true")
    bm-textarea.script(:model-value="script || ''" :label="$t('filters.script')" readonly monospace :rows="20")

  template(v-else)
    //- Save goes into the options page's action bar (top right). Without
    //- the bar (the panel shown on its own) it stays above the table.
    teleport(:to="'#' + actionsId" :disabled="!hasBar" defer)
      .filter-actions
        span.unsaved(v-if="dirty" role="status") {{ $t('filters.unsaved') }}
        bm-button.save(icon="save" :label="$t('filters.save')" :busy="saving" :disabled="!dirty" @click="save")
    p.replacing(v-if="replacing" role="status") {{ $t('filters.replacingNote') }}
    p.folders-error(v-if="foldersError" role="status")
      span {{ foldersError }}
      bm-button(icon="refresh" :label="$t('filters.retry')" @click="loadFolders(true)")
    bm-input.find(
      v-if="rows.length > FIND_FROM"
      v-model="query"
      type="search"
      icon="search"
      :label="$t('filters.find')"
      hide-label
      :placeholder="$t('filters.find')"
    )
    //- The kit table look, without lines between the rows (zebra only).
    bm-table.table(:lines="false")
      ol.rules(:aria-label="$t('filters.title')")
        li.head.bm-table__head(aria-hidden="true")
          span.bm-table__cell {{ $t('filters.colIf') }}
          span.bm-table__cell {{ $t('filters.colContains') }}
          span.bm-table__cell {{ $t('filters.colMoveTo') }}
          span.bm-table__cell
        filter-rule-row(
          v-for="i in shown"
          :key="rows[i].key"
          :rule="rows[i]"
          :index="i"
          :total="rows.length"
          :field-options="fieldOptions"
          :folder-options="folderOpts"
          :error="errors[rows[i].key] || null"
          :disabled="saving"
          @update="update(i, $event)"
          @move="move(i, $event)"
          @remove="remove(i)"
        )
        li.note(v-if="rows.length && !visible.length") {{ $t('filters.noMatch') }}
        li.more(v-if="hidden > 0")
          bm-button(icon="expand" :label="$t('filters.showMore', { n: Math.min(hidden, PAGE) })" @click="limit += PAGE")
        filter-rule-row.new-rule(
          :rule="draft"
          is-new
          :field-options="fieldOptions"
          :folder-options="folderOpts"
          :error="draftError"
          :disabled="saving"
          @update="updateDraft"
          @add="add"
        )

  bm-dialog(:open="confirming" :title="$t('filters.replaceTitle')" icon="warning" size="sm" @close="confirming = false")
    p {{ $t('filters.replaceText') }}
    template(#actions)
      bm-button.replace-cancel(icon="cancel" :label="$t('filters.replaceCancel')" @click="confirming = false")
      bm-button.replace-ok(icon="filters" :label="$t('filters.replace')" @click="startReplace")

  bm-dialog(:open="leaving" :title="$t('filters.leave')" icon="warning" size="sm" @close="stay")
    p {{ $t('filters.unsaved') }}
    template(#actions)
      bm-button.stay(icon="cancel" :label="$t('filters.stay')" @click="stay")
      bm-button.leave(icon="discard" :label="$t('filters.discard')" @click="leave")
</template>

<script>
import { nextTick } from 'vue'
import FilterRuleRow from './FilterRuleRow.vue'
import { folders as folderStore } from '#layers/core/stores/folders.js'
import { OPTIONS_ACTIONS } from '#shared/registries.js'
import { deadline, failureText, ruleErrorText, LOAD_TIMEOUT, SAVE_TIMEOUT } from '../lib/deadline.js'
import { FIELDS, toRows, toRules, newRow, move, remove, localErrors, parseField, matching, folderOptions, sameRules } from '../lib/rules.js'

const PAGE = 200
const FIND_FROM = 20 // show the find box only for longer lists
const FIELD_KEYS = { from: 'fieldFrom', to: 'fieldTo', cc: 'fieldCc', tocc: 'fieldTocc', subject: 'fieldSubject', header: 'fieldHeader', body: 'fieldBody' }

// The filter editor (plan #spec-sieve). Rules run in order on the mail
// server; the first match wins. Large lists (dan has 1,678 rules) render
// PAGE rows at a time, plus any row with an error or just added. The
// folder menus use core's folder store, shared with the mail view.
// It is the Filters panel in Options (lib/register.js). A panel is not a
// route component, so it guards leaving with a router guard of its own.
export default {
  name: 'FilterEditor',
  components: { FilterRuleRow },
  data() {
    return {
      PAGE,
      actionsId: OPTIONS_ACTIONS,
      hasBar: false,
      FIND_FROM,
      loading: true,
      loadError: '',
      readOnly: false,
      replacing: false, // the user chose to overwrite a script edited elsewhere; the next save sends replace
      confirming: false,
      script: null,
      rows: [],
      saved: [],
      foldersError: '',
      draft: newRow(''),
      draftError: null,
      query: '',
      limit: PAGE,
      pinned: [],
      errors: {},
      saving: false,
      leaving: false,
      leaveOk: false,
      loadSeq: 0,
      pendingLeave: null
    }
  },
  computed: {
    rules() { return toRules(this.rows) },
    dirty() { return !this.readOnly && (this.replacing || !sameRules(this.rules, this.saved)) },
    visible() { return matching(this.rows, this.query) },
    shown() {
      const first = this.visible.slice(0, this.limit)
      const set = new Set(first)
      const extra = this.rows.map((r, i) => i).filter(i => !set.has(i) && (this.pinned.includes(this.rows[i].key) || this.errors[this.rows[i].key]))
      return [...first, ...extra].sort((a, b) => a - b)
    },
    hidden() { return Math.max(0, this.visible.length - this.limit) },
    fieldOptions() { return FIELDS.map(f => ({ value: f, label: this.$t('filters.' + FIELD_KEYS[f]) })) },
    folders() { return folderStore.list },
    folderOpts() {
      return folderOptions(this.folders, [...this.rows, this.draft], (k, p) => this.$t(k, p), folderStore.delimiter)
    }
  },
  watch: {
    query() { this.limit = PAGE },
    folders: {
      immediate: true,
      handler() { if (!this.draft.folder) this.draft.folder = this.defaultFolder() }
    }
  },
  mounted() {
    window.addEventListener('beforeunload', this.onUnload)
    this.hasBar = !!document.getElementById(OPTIONS_ACTIONS)
    this.removeGuard = this.$router?.beforeEach?.((to, from) => this.guardLeave(to, from)) || null
    this.load()
    this.loadFolders()
  },
  beforeUnmount() {
    window.removeEventListener('beforeunload', this.onUnload)
    this.removeGuard?.()
    this.pendingLeave?.(false)
  },
  methods: {
    // Every failure ends the spinner with a message and Try again: an API
    // error, a network error, or no answer within LOAD_TIMEOUT. The folder
    // list is optional: without it the folder menus list the rules' folders.
    async load() {
      const seq = ++this.loadSeq
      this.loading = true
      this.loadError = ''
      try {
        const res = await deadline(signal => this.$api.filters.get({ signal }), LOAD_TIMEOUT, () => this.noAnswer())
        if (seq !== this.loadSeq) return
        this.readOnly = res.readOnly
        this.replacing = false
        this.script = res.script
        this.saved = res.rules
        this.rows = toRows(res.rules)
        // A stored rule that misses a part (for example an imported header
        // rule without a header name) shows a hint instead of blank cells.
        this.errors = localErrors(this.rows, (k, p) => this.$t(k, p))
        this.pinned = []
      } catch (e) {
        if (seq === this.loadSeq) this.loadError = failureText(e, this.$t)
      } finally {
        if (seq === this.loadSeq) this.loading = false
      }
    },
    // The folder tree from core's store; loads it when the mail view has not.
    // A failure shows a line with Try again; the menus still hold the
    // rules' own folders, and the rules can still be edited.
    async loadFolders(force = false) {
      if (folderStore.loaded && !force) return
      this.foldersError = ''
      try {
        await deadline(() => folderStore.load(), LOAD_TIMEOUT, () => this.noAnswer())
      } catch (e) {
        this.foldersError = this.$t('filters.foldersFailed', { message: failureText(e, this.$t) })
      }
    },
    noAnswer() {
      return Object.assign(new Error(this.$t('filters.noAnswer')), { timeout: true })
    },
    defaultFolder() {
      return this.folders.find(f => !f.noSelect && f.role !== 'inbox')?.path || this.folders.find(f => !f.noSelect)?.path || ''
    },
    updateDraft(patch) {
      Object.assign(this.draft, patch)
      this.draftError = null
    },
    // Adds the Add rule row's rule at the end, as SquirrelMail did, and
    // clears the row for the next one.
    async add() {
      const bad = localErrors([this.draft], (k, p) => this.$t(k, p))[this.draft.key]
      if (bad) {
        this.draftError = bad
        return
      }
      const row = { ...this.draft, key: newRow('').key }
      this.rows = [...this.rows, row]
      this.pinned = [...this.pinned, row.key]
      this.draft = newRow(this.draft.folder) // keep only the folder for the next rule
      this.draftError = null
      await this.reveal(row.key, false)
    },
    update(i, patch) {
      const row = this.rows[i]
      Object.assign(row, patch)
      this.clearError(row.key)
    },
    async move(i, delta) {
      const key = this.rows[i].key
      this.rows = move(this.rows, i, delta)
      if (!this.pinned.includes(key)) this.pinned = [...this.pinned, key]
      await this.reveal(key, false)
    },
    remove(i) {
      const key = this.rows[i].key
      this.rows = remove(this.rows, i)
      this.pinned = this.pinned.filter(k => k !== key)
      this.clearError(key)
    },
    clearError(key) {
      if (!this.errors[key]) return
      const rest = { ...this.errors }
      delete rest[key]
      this.errors = rest
    },
    // Leaves the read-only view with no rules. The old script stays on the
    // server until the first save, which sends replace: true.
    startReplace() {
      this.confirming = false
      this.readOnly = false
      this.replacing = true
      this.saved = []
      this.rows = []
      this.errors = {}
      this.pinned = []
    },
    async save() {
      const local = localErrors(this.rows, (k, p) => this.$t(k, p))
      if (Object.keys(local).length) {
        this.errors = local
        this.$toast(this.$t('filters.fixFirst'), { kind: 'error' })
        await this.reveal(Object.keys(local)[0])
        return
      }
      this.saving = true
      this.errors = {}
      try {
        const body = this.replacing ? { rules: this.rules, replace: true } : { rules: this.rules }
        const res = await deadline(signal => this.$api.filters.put(body, { signal }), SAVE_TIMEOUT, () => this.noAnswer())
        this.saved = res.rules
        this.replacing = false
        this.script = null
        this.pinned = []
        const n = res.rules.length
        this.$toast(this.$t(n === 1 ? 'filters.saved.one' : 'filters.saved.other', { n }), { kind: 'success' })
      } catch (e) {
        await this.failed(e)
      } finally {
        this.saving = false
      }
    },
    async failed(e) {
      if (e.code === 'SIEVE_READONLY') {
        this.$toast(this.$t.error(e), { kind: 'error' })
        await this.load()
        return
      }
      const at = parseField(e.field)
      const row = at && this.rows[at.index]
      if (row) {
        this.errors = { [row.key]: { part: at.part, message: ruleErrorText(e, this.$t) } }
        await this.reveal(row.key)
      }
      this.$toast(this.$t('filters.saveFailed', { message: failureText(e, this.$t) }), { kind: 'error' })
    },
    // Makes sure the row is rendered, then scrolls to it.
    async reveal(key, focus = true) {
      if (!this.pinned.includes(key)) this.pinned = [...this.pinned, key]
      await nextTick()
      const el = this.$el?.querySelector?.(`#rule-${key}`)
      if (!el) return
      el.scrollIntoView?.({ block: 'nearest' })
      if (focus) el.querySelector('input, select')?.focus?.()
    },
    onUnload(ev) {
      if (this.dirty) {
        ev.preventDefault()
        ev.returnValue = ''
      }
    },
    // Router guard: true lets the navigation go on. With unsaved changes it
    // opens the dialog and waits for Keep editing (false) or Leave (true).
    guardLeave(to, from) {
      if (!this.dirty || this.leaveOk || (to && from && to.path === from.path)) return true
      this.pendingLeave?.(false)
      this.leaving = true
      return new Promise(resolve => { this.pendingLeave = resolve })
    },
    answerLeave(ok) {
      this.leaving = false
      if (ok) this.leaveOk = true
      const resolve = this.pendingLeave
      this.pendingLeave = null
      resolve?.(ok)
    },
    stay() { this.answerLeave(false) },
    leave() { this.answerLeave(true) }
  }
}
</script>

<style lang="stylus" scoped>
// One set of columns for the header, every rule and the Add rule row
// (the last is wide enough for Add rule in every language, German longest):
// If [field] | contains [text] | move to [folder] | actions. The header
// look, zebra rows and cell padding come from the kit's BmTable.
.filter-editor
  --filter-cols minmax(13rem, 18rem) minmax(9rem, 1fr) minmax(9rem, 1fr) 13rem
  max-width 64rem
  color var(--bm-text)

.intro
  margin 0 0 12px
  color var(--bm-muted)

.state
  display flex
  justify-content center
  padding 32px

.find
  max-width 18rem
  margin-bottom 8px

.rules
  margin 0
  padding 0
  min-width 36rem

.head
  list-style none
  display grid
  grid-template-columns var(--filter-cols)

.note, .more
  list-style none
  padding 8px 0
  color var(--bm-muted)

.more
  display flex
  justify-content center

.filter-actions
  display flex
  justify-content flex-end
  align-items center
  gap 12px

.unsaved
  color var(--bm-muted)

.folders-error
  display flex
  align-items center
  gap 8px
  margin 0 0 8px
  color var(--bm-error)

.read-only
  .replace
    display flex
    justify-content center
    margin-top 8px
  .script
    margin-top 16px

.replacing
  margin 0 0 8px
  padding 8px 12px
  border 1px solid var(--bm-error)
  color var(--bm-error)

// Phones: each rule is a card (FilterRuleRow), so the list fits the
// screen and the column header goes away.
@media (max-width: 699.98px)
  .table
    overflow-x visible
  .rules
    min-width 0
  .head
    display none
</style>
