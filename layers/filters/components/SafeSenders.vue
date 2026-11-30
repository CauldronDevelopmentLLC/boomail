<template lang="pug">
section.safe-senders
  p.intro {{ $t('filters.safe.intro') }}

  .state(v-if="loading")
    bm-spinner(:label="$t('filters.safe.loading')")

  bm-empty-state.load-error(v-else-if="loadError" icon="error" :title="$t('filters.safe.loadFailed')" :text="loadError")
    template(#actions)
      bm-button(icon="refresh" :label="$t('filters.retry')" @click="load")

  template(v-else)
    //- Save in the options page's action bar (top right), as on Filters.
    teleport(:to="'#' + actionsId" :disabled="!hasBar" defer)
      .safe-actions
        span.unsaved(v-if="dirty" role="status") {{ $t('filters.unsaved') }}
        bm-button.save(icon="save" :label="$t('filters.save')" :busy="saving" :disabled="!dirty" @click="save")

    //- One address or domain per line.
    bm-textarea.entries(
      v-model="text"
      :label="$t('filters.safe.entries')"
      :hint="$t('filters.safe.entriesHint')"
      :placeholder="$t('filters.safe.placeholder')"
      :error="entryError"
      :rows="8"
      :disabled="saving"
    )

    h3 {{ $t('filters.safe.contactsTitle', { n: contacts.length }) }}
    p.note {{ $t('filters.safe.contactsText') }}
    template(v-if="contacts.length")
      bm-input.find(
        v-if="contacts.length > SHOW"
        v-model="query"
        type="search"
        icon="search"
        :label="$t('filters.safe.find')"
        hide-label
        :placeholder="$t('filters.safe.find')"
      )
      bm-table.contacts(:lines="false")
        ul.contact-list(:aria-label="$t('filters.safe.contactsList')")
          li.bm-table__row.bm-table__cell(v-for="c in shown" :key="c" :data-contact="c")
            span.address {{ c }}
            bm-button.remove(
              icon="remove"
              size="sm"
              :title="$t('filters.safe.remove', { address: c })"
              :disabled="saving"
              @click="removeContact(c)"
            )
      p.note(v-if="matches.length > shown.length") {{ $t('filters.safe.more', { shown: shown.length, total: matches.length }) }}
      p.note(v-else-if="query && !matches.length") {{ $t('filters.safe.noMatch') }}
</template>

<script>
import { OPTIONS_ACTIONS } from '#shared/registries.js'

// Options › Safe senders: the user's list (addresses and domains, one per
// line) and the people they wrote to, which boomail adds by itself; here
// they can only be removed. Saved together with Save (PUT
// /api/filters/safe). Mail from any of them skips Spam; filters still apply.
export default {
  name: 'SafeSenders',
  data() {
    return {
      actionsId: OPTIONS_ACTIONS,
      hasBar: false,
      SHOW: 200,
      loading: true,
      loadError: '',
      saving: false,
      text: '',
      contacts: [],
      saved: { text: '', contacts: [] },
      entryError: '',
      query: ''
    }
  },
  computed: {
    dirty() {
      return this.text.trim() !== this.saved.text.trim() || this.contacts.length !== this.saved.contacts.length
    },
    matches() {
      const q = this.query.trim().toLowerCase()
      return q ? this.contacts.filter(c => c.includes(q)) : this.contacts
    },
    shown() {
      return this.matches.slice(0, this.SHOW)
    }
  },
  mounted() {
    this.hasBar = !!document.getElementById(OPTIONS_ACTIONS)
    this.load()
  },
  methods: {
    lines() {
      return this.text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    },
    apply(r) {
      this.text = r.entries.join('\n')
      this.contacts = [...r.contacts]
      this.saved = { text: this.text, contacts: [...r.contacts] }
    },
    async load() {
      this.loading = true
      this.loadError = ''
      try {
        this.apply(await this.$api.filters.safeGet())
      } catch (err) {
        this.loadError = this.$t.error(err)
      } finally {
        this.loading = false
      }
    },
    removeContact(c) {
      this.contacts = this.contacts.filter(x => x !== c)
    },
    async save() {
      if (this.saving) return
      this.saving = true
      this.entryError = ''
      const entries = this.lines()
      try {
        this.apply(await this.$api.filters.safePut({ entries, contacts: this.contacts }))
        this.$toast(this.$t('filters.safe.saved'), { kind: 'success' })
      } catch (err) {
        const m = /^entries\[(\d+)\]$/.exec(err?.field || '')
        if (m) this.entryError = this.$t('filters.safe.badEntry', { entry: entries[Number(m[1])] })
        this.$toast(this.$t('filters.saveFailed', { message: this.entryError || this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.saving = false
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.safe-senders
  max-width 720px

.intro, .note
  color var(--bm-muted)
  margin 0 0 10px

h3
  margin 20px 0 4px
  font-size 1em

.state
  display flex
  justify-content center
  padding 24px

.safe-actions
  display flex
  align-items center
  gap 8px

.unsaved
  color var(--bm-muted)

.find
  max-width 320px
  margin-bottom 8px

.contacts
  max-width 480px

.contact-list
  list-style none
  margin 0
  padding 0

  li
    display flex
    align-items center
    gap 8px

.address
  flex 1
  min-width 0
  overflow hidden
  text-overflow ellipsis
  white-space nowrap
</style>
