<template lang="pug">
.from-field
  bm-combobox(
    ref="combo"
    :model-value="modelValue"
    :label="$t('compose.from')"
    size="sm"
    :label-position="labelPosition"
    :entries="entries"
    :error="error"
    :placeholder="$t('compose.fromPlaceholder')"
    @update:model-value="onValue"
    @select="onSelect"
  )
</template>

<script>
// The From field (plan #spec-compose). Lists the user's own entries. A fixed
// entry is used as it is; on a wildcard entry the user types the name before
// the @. Nothing outside the list can be picked.
//   v-model: the complete address, or "" while a wildcard name part is empty
//   v-model:index: the picked entry
import { isWildcardEmail, wildcardDomain } from '#layers/compose/utils/reply-from.js'

export default {
  name: 'FromField',
  props: {
    identities: { type: Array, required: true },
    modelValue: { type: String, default: '' },
    index: { type: Number, default: 0 },
    error: { type: String, default: '' },
    labelPosition: { type: String, default: 'side' } // 'side' or 'top' (narrow screens)
  },
  emits: ['update:modelValue', 'update:index'],
  computed: {
    // Plain entries: no hint text (no "default", no "type the name" note).
    entries() {
      return this.identities.map(x => {
        const shown = isWildcardEmail(x.email) ? `…@${wildcardDomain(x.email)}` : x.email
        return { value: x.email, label: x.name ? `${x.name} <${shown}>` : shown }
      })
    }
  },
  methods: {
    onValue(v) { this.$emit('update:modelValue', v || '') },
    onSelect(i) { if (i !== this.index) this.$emit('update:index', i) },
    focus() { this.$refs.combo?.focus?.() }
  }
}
</script>

<style lang="stylus" scoped>
.from-field
  min-width 0
</style>
