<template lang="pug">
section.options-display
  template(v-if="ready")
    .fields
      bm-input.page-size(
        v-model="form.pageSize"
        type="number"
        :label="$t('options.pageSize')"
        :hint="$t('options.pageSizeHint')"
        :error="errors['display.pageSize'] || ''"
      )
    h3 {{ $t('options.columnsTitle') }}
    p.intro {{ $t('options.columnsIntro') }}
    //- The kit table look: one cell per row, zebra and a line under each.
    bm-table.column-table
      ol.column-list
        li.bm-table__row.bm-table__cell(v-for="(c, i) in form.columns" :key="c.id" :class="{ off: !c.shown }" :data-column="c.id")
          bm-checkbox(
            v-model="c.shown"
            :label="$t('options.column.' + c.id)"
          )
          .spacer
          bm-button.up(
            icon="moveUp"
            :title="$t('options.moveUp')"
            :disabled="i === 0"
            @click="move(i, -1)"
          )
          bm-button.down(
            icon="moveDown"
            :title="$t('options.moveDown')"
            :disabled="i === form.columns.length - 1"
            @click="move(i, 1)"
          )
    p.error(v-if="errors['list.columns']" role="alert") {{ errors['list.columns'] }}
    options-save-bar(:busy="busy" :dirty="dirty" @save="save" @reset="reset")
  bm-spinner(v-else :label="$t('options.loading')")
</template>

<script>
import prefsPanel from '../../mixins/prefsPanel.js'
import { COLUMNS } from '#shared/prefs/list.js'
import { columnRows } from '../../format.js'
import OptionsSaveBar from './SaveBar.vue'

// Options → Messages: messages per page and the message list columns.
// Language, time zone, date and hour format are under General.
export default {
  name: 'OptionsDisplayPanel',
  components: { OptionsSaveBar },
  mixins: [prefsPanel],
  methods: {
    fromPrefs() {
      return {
        pageSize: this.$prefs.get('display').pageSize,
        columns: columnRows(COLUMNS, this.$prefs.get('list').columns)
      }
    },
    toPrefs({ columns, ...form }) {
      return {
        display: { pageSize: Number(form.pageSize) },
        list: { columns: columns.filter(c => c.shown).map(c => c.id) }
      }
    },
    validate(form) {
      const errors = {}
      const n = Number(form.pageSize)
      if (String(form.pageSize).trim() === '' || !Number.isInteger(n) || n < 10 || n > 1000) {
        errors['display.pageSize'] = this.$t('options.pageSizeError')
      }
      if (!form.columns.some(c => c.shown)) errors['list.columns'] = this.$t('options.columnNeedOne')
      return errors
    },
    move(i, by) {
      const list = this.form.columns
      const j = i + by
      if (j < 0 || j >= list.length) return
      list.splice(j, 0, list.splice(i, 1)[0])
    }
  }
}
</script>

<style lang="stylus" scoped>
.options-display
  max-width 720px

.fields
  display grid
  grid-template-columns 1fr 1fr
  gap 12px

  @media (max-width 600px)
    grid-template-columns 1fr

h3
  margin 24px 0 4px
  font-size 1em

.intro
  color var(--bm-muted)
  margin 0 0 10px

.column-table
  max-width 420px

.column-list
  list-style none
  margin 0
  padding 0

  li
    display flex
    align-items center
    gap 4px

    &.off
      color var(--bm-muted)

.spacer
  flex 1

.error
  color var(--bm-error)
</style>
