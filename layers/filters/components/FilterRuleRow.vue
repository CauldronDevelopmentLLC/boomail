<template lang="pug">
li.filter-rule(
  :id="isNew ? null : 'rule-' + rule.key"
  :class="{ 'has-error': !!error, 'is-new': isNew, 'bm-table__row': !isNew }"
  :data-index="isNew ? null : index"
)
  .cell.bm-table__cell.if
    span.word(aria-hidden="true") {{ $t('filters.colIf') }}
    bm-select.field(
      :model-value="rule.field"
      :label="name('field')"
      hide-label
      :options="fieldOptions"
      :disabled="disabled"
      @update:model-value="set('field', $event)"
    )
    bm-input.header(
      v-if="rule.field === 'header'"
      :model-value="rule.header"
      :label="name('header')"
      hide-label
      :placeholder="$t('filters.header')"
      :maxlength="200"
      :error="part('header')"
      :disabled="disabled"
      @update:model-value="set('header', $event)"
    )
  .cell.bm-table__cell.contains
    span.word(aria-hidden="true") {{ $t('filters.colContains') }}
    bm-input.value(
      :model-value="rule.value"
      :label="name('contains')"
      hide-label
      :maxlength="1000"
      :error="part('value')"
      :disabled="disabled"
      @update:model-value="set('value', $event)"
      @enter="isNew && $emit('add')"
    )
  .cell.bm-table__cell.folder
    span.word(aria-hidden="true") {{ $t('filters.colMoveTo') }}
    bm-select.target(
      :model-value="rule.folder"
      :label="name('folder')"
      hide-label
      :options="folderOptions"
      :error="part('folder')"
      :disabled="disabled"
      @update:model-value="set('folder', $event)"
    )
  .cell.bm-table__cell.actions
    template(v-if="isNew")
      bm-button.add(icon="addRule" :label="$t('filters.add')" :disabled="disabled" @click="$emit('add')")
    template(v-else)
      bm-button.up(
        icon="moveUp"
        :title="$t('filters.moveUp')"
        :disabled="disabled || index === 0"
        @click="$emit('move', -1)"
      )
      bm-button.down(
        icon="moveDown"
        :title="$t('filters.moveDown')"
        :disabled="disabled || index === total - 1"
        @click="$emit('move', 1)"
      )
      bm-button.remove(
        icon="remove"
        :title="$t('filters.remove')"
        :disabled="disabled"
        @click="$emit('remove')"
      )
  p.rule-error(v-if="error && !error.part" role="alert") {{ error.message }}
</template>

<script>
// One row of the filter table: If [field] contains [text] move to [folder],
// with up, down and remove. A header rule shows its header name next to
// the field menu, in the same cell, so the row stays one line. With is-new it is the Add rule row at the
// bottom: the same cells, and an Add button instead of the row actions.
// The columns come from --filter-cols on the table (FilterEditor), so every
// row, the header and the Add rule row line up. The zebra rows and cell
// padding come from the kit's BmTable (bm-table__row, bm-table__cell); the
// Add rule row is not a table row, so it has no zebra tint. On phones the row is a
// small card instead: "If [field] [header]", "contains [text]", then
// "move to [folder]" with the icon-only row buttons on its right. The
// words (.word) show only there; on wider screens the header row says them.
export default {
  name: 'FilterRuleRow',
  props: {
    rule: { type: Object, required: true }, // { key, field, header, value, folder }
    index: { type: Number, default: -1 },
    total: { type: Number, default: 0 },
    fieldOptions: { type: Array, required: true },
    folderOptions: { type: Array, required: true },
    error: { type: Object, default: null }, // { part: 'value' | 'header' | 'folder' | null, message }
    disabled: { type: Boolean, default: false },
    isNew: { type: Boolean, default: false }
  },
  emits: ['update', 'move', 'remove', 'add'],
  methods: {
    // "Rule 3: Contains", "New rule: Contains": the hidden field labels.
    name(what) {
      return this.isNew ? this.$t(`filters.newRuleLabel.${what}`) : this.$t(`filters.ruleLabel.${what}`, { n: this.index + 1 })
    },
    part(p) {
      return this.error && this.error.part === p ? this.error.message : ''
    },
    set(key, value) {
      this.$emit('update', { [key]: value ?? '' })
    }
  }
}
</script>

<style lang="stylus" scoped>
.filter-rule
  list-style none
  display grid
  grid-template-columns var(--filter-cols)
  align-items start
  &.has-error
    box-shadow inset 3px 0 0 var(--bm-error)
  &.is-new
    margin-top 10px

.cell
  min-width 0

.word
  display none

.if
  display flex
  gap 4px
  .field
    flex 1 1 auto
    min-width 0
  .header
    flex 1 1 0
    min-width 0

.actions
  display flex
  gap 2px
  align-items center
  min-height 2rem

.rule-error
  grid-column 1 / -1
  margin 0 0.75rem 0.35rem
  color var(--bm-error)

// Phones: a card per rule, no sideways scrolling at 390px.
@media (max-width: 699.98px)
  .filter-rule
    grid-template-columns minmax(0, 1fr) auto
    grid-template-areas 'match match' 'contains contains' 'folder actions'
    gap 4px 6px
    padding 6px
    &.is-new
      margin-top 8px
  .cell
    padding 0
  .rule-error
    margin 0
  // The area is "match", not "if": Stylus reads if as a keyword.
  .if
    grid-area match
  .contains
    grid-area contains
  .folder
    grid-area folder
  .actions
    grid-area actions
    align-self start
  .if, .contains, .folder
    display flex
    align-items flex-start
    gap 4px
    > :not(.word)
      flex 1 1 0
      min-width 0
  .word
    display block
    flex 0 0 3.6rem
    line-height 2rem
    color var(--bm-muted)
    font-size 0.9em
</style>
