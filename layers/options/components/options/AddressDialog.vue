<template lang="pug">
bm-dialog(
  :open="open"
  :title="entry ? $t('options.editAddressTitle') : $t('options.newAddressTitle')"
  :icon="entry ? 'rename' : 'addRule'"
  size="md"
  @close="$emit('close')"
)
  .address-dialog
    bm-input.email(
      v-model="draft.email"
      :label="$t('options.identityEmail')"
      :hint="$t('options.wildcardHint')"
      :error="errors.email || ''"
      :maxlength="254"
      required
      @enter="done"
    )
    bm-input.name(
      v-model="draft.name"
      :label="$t('options.identityName')"
      :error="errors.name || ''"
      :maxlength="200"
      autocomplete="name"
      @enter="done"
    )
    bm-input.reply-to(
      v-model="draft.replyTo"
      type="email"
      :label="$t('options.identityReplyTo')"
      :error="errors.replyTo || ''"
      @enter="done"
    )
    bm-textarea.signature(
      v-model="draft.signature"
      :label="$t('options.identitySignature')"
      :error="errors.signature || ''"
      :rows="5"
      monospace
      autosize
    )
    bm-checkbox.default(
      v-model="draft.default"
      :label="$t('options.useDefault')"
      :hint="lockedDefault ? $t('options.defaultHint') : ''"
      :disabled="lockedDefault"
    )
  template(#actions)
    bm-button.cancel(icon="cancel" :label="$t('options.cancel')" @click="$emit('close')")
    bm-button.done(icon="success" :label="$t('options.done')" :title="$t('options.doneTip')" @click="done")
</template>

<script>
import * as s from '#shared/schema.js'
import { address } from '#shared/prefs/identities.js'
import { fieldText } from '../../mixins/prefsPanel.js'

const blank = () => ({ email: '', name: '', replyTo: '', signature: '', default: false })

// Edit one From address, or add one (entry null). Done checks the address
// and emits save(entry); the panel puts it in its form and the options
// action bar's Save stores it, like every other change in Options.
//   taken: the other addresses on the list (for the duplicate check)
//   first: the list is empty, so this address becomes the default
export default {
  name: 'OptionsAddressDialog',
  props: {
    open: { type: Boolean, required: true },
    entry: { type: Object, default: null },
    taken: { type: Array, default: () => [] },
    first: { type: Boolean, default: false }
  },
  emits: ['close', 'save'],
  data() {
    return { draft: blank(), errors: {} }
  },
  computed: {
    // The default stays until another address takes it, so a list always
    // has one.
    lockedDefault() {
      return this.first || !!this.entry?.default
    }
  },
  watch: {
    open: { immediate: true, handler(v) { if (v) this.reset() } }
  },
  methods: {
    reset() {
      const e = this.entry || {}
      this.draft = {
        email: e.email || '', name: e.name || '', replyTo: e.replyTo || '', signature: e.signature || '',
        default: this.first || !!e.default
      }
      this.errors = this.entry?.errors ? { ...this.entry.errors } : {}
    },
    value() {
      const d = this.draft
      return { email: d.email.trim(), name: d.name.trim(), replyTo: d.replyTo.trim(), signature: d.signature, default: !!d.default }
    },
    validate(v) {
      const errors = {}
      for (const e of s.check(address, v).errors) {
        if (!errors[e.path]) errors[e.path] = fieldText(this.$t, `identities.addresses[0].${e.path}`) || e.message
      }
      const taken = new Set(this.taken.map(a => String(a).trim().toLowerCase()))
      if (!errors.email && taken.has(v.email.toLowerCase())) errors.email = this.$t('options.identityDuplicate')
      return errors
    },
    done() {
      const v = this.value()
      this.errors = this.validate(v)
      if (Object.keys(this.errors).length) return
      this.$emit('save', v)
    }
  }
}
</script>

<style lang="stylus" scoped>
.address-dialog
  display flex
  flex-direction column
  gap 10px
</style>
