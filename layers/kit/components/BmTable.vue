<template lang="pug">
.bm-table(:class="{ 'bm-table--lines': lines }")
  slot
</template>

<script>
// The one table look: a header row on --bm-list-header, zebra rows on
// --bm-alt-row, the same cell padding, no outer border or rounded corners
// and, with lines (the default), a 1px --bm-border line under every row.
// It wraps either a real table (thead, tbody, tfoot) or markup that is not
// a table, such as an editable CSS grid list. That markup marks its parts:
// bm-table__head (the header row), bm-table__row (a body row, zebra) and
// bm-table__cell (a padded cell). The wrapper scrolls sideways when the
// table is wider than the page. The rules have low specificity, so a page
// can still lay out its own cells (widths, alignment, a phone card view).
export default {
  name: 'BmTable',
  props: {
    lines: { type: Boolean, default: true }
  }
}
</script>

<style lang="stylus" scoped>
.bm-table
  overflow-x auto
  color var(--bm-text)

// :where() keeps these at the specificity of one class, so page styles win.
:where(.bm-table) :deep(:where(table))
  width 100%
  border-collapse collapse
  font-variant-numeric tabular-nums

:where(.bm-table) :deep(:where(th, td, .bm-table__cell))
  padding 0.35rem 0.75rem
  text-align left
  vertical-align middle

:where(.bm-table) :deep(:where(th, td))
  white-space nowrap

:where(.bm-table) :deep(:where(thead th, .bm-table__head))
  background var(--bm-list-header)
  color var(--bm-text)
  font-weight 600

// Zebra: every second body row, counted among the rows only.
:where(.bm-table) :deep(:where(tbody > tr:nth-child(even), .bm-table__row:nth-child(even of .bm-table__row)))
  background var(--bm-alt-row)

// Lines between rows: under each cell of a real table, under each row of
// other markup (its cells need not be the same height).
:where(.bm-table--lines) :deep(:where(th, td, .bm-table__head, .bm-table__row))
  border-bottom 1px solid var(--bm-border)

:where(.bm-table--lines) :deep(:where(tfoot th, tfoot td))
  border-bottom none
  border-top 2px solid var(--bm-border)

:where(.bm-table) :deep(:where(tfoot th, tfoot td))
  font-weight 600
</style>
