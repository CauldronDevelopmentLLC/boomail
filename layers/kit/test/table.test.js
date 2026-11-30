// @vitest-environment happy-dom
// BmTable: the one table look. The look itself (header, zebra, lines,
// padding) is checked in the browser by test/e2e/tables.spec.js; here the
// markup, the lines option and the rules the stylesheet holds.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mount } from '@vue/test-utils'
import { parse } from 'vue/compiler-sfc'
import stylus from 'stylus'
import { describe, expect, it } from 'vitest'
import BmTable from '../components/BmTable.vue'

const css = (() => {
  // Vitest runs from the repo root; happy-dom leaves import.meta.url without a file scheme.
  const file = join(process.cwd(), 'layers/kit/components/BmTable.vue')
  const { descriptor } = parse(readFileSync(file, 'utf8'))
  return stylus(descriptor.styles[0].content).render().replace(/\s+/g, ' ')
})()

describe('BmTable', () => {
  it('wraps its slot and draws lines between rows by default', () => {
    const w = mount(BmTable, { slots: { default: '<table><tbody><tr><td>a</td></tr></tbody></table>' } })
    expect(w.classes()).toEqual(['bm-table', 'bm-table--lines'])
    expect(w.find('table td').text()).toBe('a')
  })

  it('turns the lines off with lines false', () => {
    const w = mount(BmTable, { props: { lines: false }, slots: { default: '<ol><li class="bm-table__row">a</li></ol>' } })
    expect(w.classes()).toEqual(['bm-table'])
    expect(w.find('li.bm-table__row').exists()).toBe(true)
  })

  it('styles real tables and marked grid rows with the same rules', () => {
    // Header: thead cells and bm-table__head share one rule.
    expect(css).toMatch(/thead th, \.bm-table__head\)\) \{ background: var\(--bm-list-header\);/)
    // Zebra: every second tbody row or bm-table__row, on --bm-alt-row.
    expect(css).toMatch(/tbody > tr:nth-child\(even\), \.bm-table__row:nth-child\(even of \.bm-table__row\)\)\) \{ background: var\(--bm-alt-row\);/)
    // One cell padding.
    expect(css).toMatch(/th, td, \.bm-table__cell\)\) \{ padding: 0\.35rem 0\.75rem;/)
    // Lines only with bm-table--lines; never a rounded or outer border.
    expect(css).toMatch(/\.bm-table--lines\) :deep\(:where\(th, td, \.bm-table__head, \.bm-table__row\)\) \{ border-bottom: 1px solid var\(--bm-border\);/)
    expect(css).not.toMatch(/border-radius|border:/)
  })
})
