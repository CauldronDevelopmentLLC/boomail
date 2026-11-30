<template lang="pug">
.editor-headers
  bm-input(
    v-for="f in fields"
    :key="f.key"
    :ref="f.key"
    :model-value="f.value"
    :label="$t(`compose.${f.key}`)"
    size="sm"
    :label-position="labelPosition"
    :type="f.key === 'subject' ? 'text' : 'email'"
    :multiple="f.key !== 'subject'"
    :autocomplete="f.key === 'subject' ? 'off' : 'email'"
    :maxlength="f.key === 'subject' ? 2000 : null"
    :error="errors[f.key] || ''"
    @update:model-value="$emit(`update:${f.key}`, $event)"
  )
</template>

<script>
// To, Cc, Bcc and Subject. The browser suggests addresses (autocomplete="email");
// boomail has no address book. Labels sit beside the fields; the page sets
// --bm-label-width so they line up with From.
export default {
  name: 'EditorHeaders',
  props: {
    to: { type: String, default: '' },
    cc: { type: String, default: '' },
    bcc: { type: String, default: '' },
    subject: { type: String, default: '' },
    errors: { type: Object, default: () => ({}) }, // { to, cc, bcc } from a BAD_REQUEST or RECIPIENT_REFUSED
    labelPosition: { type: String, default: 'side' } // 'side' or 'top' (narrow screens)
  },
  emits: ['update:to', 'update:cc', 'update:bcc', 'update:subject'],
  computed: {
    fields() {
      return ['to', 'cc', 'bcc', 'subject'].map(key => ({ key, value: this[key] }))
    }
  },
  methods: {
    focus(key) {
      const r = this.$refs[key]
      ;(Array.isArray(r) ? r[0] : r)?.focus?.()
    }
  }
}
</script>

<style lang="stylus" scoped>
.editor-headers
  display flex
  flex-direction column
  gap 4px
</style>
