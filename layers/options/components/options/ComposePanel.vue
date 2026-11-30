<template lang="pug">
section.options-compose
  p.intro {{ $t('options.identitiesIntro') }}
  template(v-if="ready")
    bm-empty-state(
      v-if="!form.addresses.length"
      icon="identities"
      :title="$t('options.identitiesEmpty')"
      :text="$t('options.identitiesEmptyText')"
    )
      template(#actions)
        bm-button(
          v-if="loginAddress"
          icon="addRule"
          :label="$t('options.addLogin', { address: loginAddress })"
          @click="addLogin"
        )
    //- The kit table look, like the other option lists: zebra rows, a line
    //- under each, no boxes around the rows.
    bm-table.address-table(v-else)
      ul.address-list
        li.address.bm-table__row(
          v-for="(entry, i) in form.addresses"
          :key="entry.key"
          :data-index="i"
          :class="{ default: entry.default, invalid: !!rowError(i) }"
        )
          //- The address is plain text; the pencil opens the edit dialog.
          .open
            span.email {{ entry.email || $t('options.noAddress') }}
            span.badge(v-if="entry.default") {{ $t('options.identityDefault') }}
          .row-actions
            bm-button.edit(
              icon="rename"
              :title="$t('options.editAddress', { address: entry.email })"
              @click="edit(i)"
            )
            bm-button.up(
              icon="moveUp"
              :title="$t('options.moveUp')"
              :disabled="i === 0"
              @click="move(i, -1)"
            )
            bm-button.down(
              icon="moveDown"
              :title="$t('options.moveDown')"
              :disabled="i === form.addresses.length - 1"
              @click="move(i, 1)"
            )
            bm-button.remove(
              icon="delete"
              :title="form.addresses.length > 1 ? $t('options.removeAddress', { address: entry.email }) : $t('options.keepOne')"
              :disabled="form.addresses.length < 2"
              @click="removing = i"
            )
          p.row-error(v-if="rowError(i)" role="alert") {{ rowError(i) }}
    .add
      bm-button.add-identity(
        icon="addRule"
        :label="$t('options.addAddress')"
        :title="$t('options.addAddressTip')"
        @click="edit(-1)"
      )

    h3 {{ $t('options.composeSettings') }}
    .compose-settings
      .checks
        bm-checkbox.sig-enabled(v-model="form.options.enabled" :label="$t('options.sigEnabled')")
        bm-checkbox.sig-first(
          v-model="form.options.sigFirst"
          :label="$t('options.sigFirst')"
          :disabled="!form.options.enabled"
        )
      bm-select.citation(
        v-model="form.compose.citationStyle"
        :label="$t('options.citationStyle')"
        :options="citationOptions"
      )
      .checks
        bm-checkbox.self-reply-all(v-model="form.compose.includeSelfReplyAll" :label="$t('options.includeSelfReplyAll')")
        bm-checkbox.request-mdn(v-model="form.compose.requestMdn" :label="$t('options.requestMdn')")
    options-save-bar(:busy="busy" :dirty="dirty" @save="save" @reset="reset")

    options-address-dialog(
      :open="editing !== null"
      :entry="editingEntry"
      :taken="takenEmails"
      :first="!form.addresses.length"
      @close="editing = null"
      @save="applyEdit"
    )
    bm-dialog(
      :open="removing !== null"
      :title="$t('options.removeTitle')"
      icon="delete"
      size="sm"
      @close="removing = null"
    )
      p.remove-text {{ $t('options.removeText', { address: removingEmail }) }}
      template(#actions)
        bm-button.keep(icon="cancel" :label="$t('options.cancel')" @click="removing = null")
        bm-button.confirm-remove(
          icon="delete"
          :label="$t('options.remove')"
          @click="confirmRemove"
        )
  bm-spinner(v-else :label="$t('options.loading')")
</template>

<script>
import * as s from '#shared/schema.js'
import { address, migrate } from '#shared/prefs/identities.js'
import { CITATION_STYLES } from '#shared/prefs/compose.js'
import { citationDate } from '#layers/core/lib/dates.js'
import prefsPanel, { fieldText } from '../../mixins/prefsPanel.js'
import OptionsSaveBar from './SaveBar.vue'
import OptionsAddressDialog from './AddressDialog.vue'

let nextKey = 1

const blank = () => ({ key: nextKey++, email: '', name: '', signature: '', replyTo: '', default: false })
const FIELDS = ['email', 'name', 'signature', 'replyTo']
// The date in the quote line sample: 15 November 2026, 15:45 in Los Angeles.
const CITATION_SAMPLE = new Date(Date.UTC(2026, 10, 15, 23, 45))

// The Compose section: the From addresses (each with its own name,
// signature and Reply-To), then the signature and reply settings.
// A row shows the address; its pencil button opens the edit dialog. The
// dialog, the arrows and the trash change the form; the options action
// bar's Save stores everything at once and Cancel takes it all back,
// as in every other section.
export default {
  name: 'OptionsComposePanel',
  components: { OptionsSaveBar, OptionsAddressDialog },
  mixins: [prefsPanel],
  data() {
    return { editing: null, removing: null }
  },
  computed: {
    loginAddress() {
      return this.$session.user || ''
    },
    // Each style as compose writes it, in the UI language: compose's own
    // quote keys when the compose layer is there, else options' copies.
    citationOptions() {
      const name = this.$t('options.citationSampleName')
      const date = citationDate(CITATION_SAMPLE, this.$prefs.get('display')?.timezone, this.$t.tag || 'en')
      const own = { author_said: 'compose.quote.said', date_time_author: 'compose.quote.onWrote' }
      return CITATION_STYLES.map(value => {
        const key = own[value] && this.$t.has?.(own[value]) ? own[value] : `options.citation.${value}`
        return { value, label: this.$t(key, { name, date }) }
      })
    },
    // The entry the dialog edits (with its saved errors), or null for a new one.
    editingEntry() {
      const i = this.editing
      if (i === null || i < 0) return null
      const entry = this.form.addresses[i]
      if (!entry) return null
      const errors = {}
      for (const f of FIELDS) {
        const e = this.errors[`identities.addresses[${i}].${f}`]
        if (e) errors[f] = e
      }
      return { ...entry, errors }
    },
    takenEmails() {
      return this.form.addresses.filter((_, k) => k !== this.editing).map(a => a.email)
    },
    removingEmail() {
      return this.removing === null ? '' : this.form.addresses[this.removing]?.email || ''
    }
  },
  methods: {
    fromPrefs() {
      const sec = migrate(JSON.parse(JSON.stringify(this.$prefs.get('identities'))))
      const sig = this.$prefs.get('signature')
      return {
        addresses: sec.addresses.map(a => ({ ...blank(), ...a })),
        options: { enabled: sig.enabled, sigFirst: sig.sigFirst },
        compose: { ...this.$prefs.get('compose') }
      }
    },
    toPrefs(form) {
      const addresses = form.addresses.map(a => ({
        email: a.email.trim(), name: a.name.trim(), signature: a.signature, replyTo: a.replyTo.trim(), default: !!a.default
      }))
      if (addresses.length && !addresses.some(a => a.default)) addresses[0].default = true
      return {
        identities: { addresses },
        signature: form.options,
        compose: form.compose
      }
    },
    validate(form) {
      const errors = {}
      const seen = new Set()
      form.addresses.forEach(({ key: _key, ...a }, i) => {
        const r = s.check(address, a)
        for (const e of r.errors) {
          const k = `identities.addresses[${i}].${e.path}`
          errors[k] ??= fieldText(this.$t, k) || e.message
        }
        const key = `identities.addresses[${i}].email`
        const email = a.email.trim().toLowerCase()
        if (!errors[key] && seen.has(email)) errors[key] = this.$t('options.identityDuplicate')
        seen.add(email)
      })
      return errors
    },
    // The first error of a row, shown under it.
    rowError(i) {
      for (const f of FIELDS) {
        const e = this.errors[`identities.addresses[${i}].${f}`]
        if (e) return f === 'email' ? e : this.$t('options.rowError', { field: this.$t(`options.field.${f}`), message: e })
      }
      return ''
    },
    // i: the row to edit, or -1 for a new address.
    edit(i) {
      this.editing = i
    },
    applyEdit(value) {
      const list = this.form.addresses
      const i = this.editing
      let at
      if (i === null || i < 0) {
        list.push({ ...blank(), ...value })
        at = list.length - 1
      } else {
        Object.assign(list[i], value)
        at = i
      }
      if (list[at].default) list.forEach((a, k) => { a.default = k === at })
      this.dropErrors(at)
      this.editing = null
    },
    dropErrors(i) {
      const prefix = `identities.addresses[${i}].`
      this.errors = Object.fromEntries(Object.entries(this.errors).filter(([k]) => !k.startsWith(prefix)))
    },
    addLogin() {
      this.form.addresses.push({ ...blank(), email: this.loginAddress, default: true })
    },
    confirmRemove() {
      const i = this.removing
      this.removing = null
      const list = this.form.addresses
      if (i === null || list.length < 2) return
      const [gone] = list.splice(i, 1)
      if (gone.default) list[0].default = true
      // Row numbers moved; the errors come back on the next Save.
      this.errors = {}
    },
    move(i, by) {
      const list = this.form.addresses
      const j = i + by
      if (j < 0 || j >= list.length) return
      list.splice(j, 0, list.splice(i, 1)[0])
      this.errors = {}
    }
  }
}
</script>

<style lang="stylus" scoped>
.options-compose
  max-width 820px

.compose-settings
  display flex
  flex-direction column
  gap 12px
  max-width 560px

.intro
  color var(--bm-muted)
  margin 0 0 12px

.checks
  display flex
  flex-direction column
  gap 6px

h3
  margin 24px 0 4px
  font-size 1em

.address-table
  margin 0 0 12px
  max-width 560px

.address-list
  list-style none
  margin 0
  padding 0

// A table row: the address, then its buttons; an error under it.
.address
  display flex
  flex-wrap wrap
  align-items center
  gap 2px
  padding 2px 4px 2px 0
  border-left 3px solid transparent

  // The default address: an accent bar on the left, bold, and its badge.
  &.default
    border-left-color var(--bm-accent)
    .email
      font-weight 600

  &.invalid
    border-left-color var(--bm-error)

.open
  flex 1 1 0
  min-width 0
  display flex
  align-items center
  gap 8px
  padding 6px 8px
  color var(--bm-text)

// One line; a long address ends in an ellipsis.
.email
  min-width 0
  overflow hidden
  text-overflow ellipsis
  white-space nowrap

.badge
  flex none
  padding 1px 8px
  border-radius 3px
  background var(--bm-accent)
  color var(--bm-on-accent)
  font-size 0.8em
  font-weight 600

.row-actions
  flex none
  display flex
  align-items center
  gap 2px

.row-error
  flex 1 0 100%
  margin 0
  padding 0 8px 4px
  color var(--bm-error)
  font-size 0.9em

.remove-text
  margin 0
  overflow-wrap anywhere
</style>
