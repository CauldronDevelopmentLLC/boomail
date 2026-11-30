// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import BmChip from '#layers/kit/components/BmChip.vue'

const $t = (k, p) => (k === 'kit.remove' ? `Remove ${p.name}` : k)

describe('BmChip', () => {
  it('shows the label; no x unless removable', () => {
    const w = mount(BmChip, { props: { label: 'This folder' }, global: { mocks: { $t } } })
    expect(w.text()).toBe('This folder')
    expect(w.find('button').exists()).toBe(false)
  })

  it('a bare x removes it, named by removeTitle or Remove <label>', async () => {
    const w = mount(BmChip, { props: { label: '3 selected', removable: true }, global: { mocks: { $t } } })
    const x = w.find('button.bm-chip__remove')
    expect(x.attributes('aria-label')).toBe('Remove 3 selected')
    await x.trigger('click')
    expect(w.emitted('remove')).toHaveLength(1)
    await w.setProps({ removeTitle: 'Drop the selection' })
    expect(w.find('button').attributes('title')).toBe('Drop the selection')
  })

  it('uses the kit corner radius, and the x has no box', () => {
    const src = readFileSync(resolve(process.cwd(), 'layers/kit/components/BmChip.vue'), 'utf8')
    expect(src).toMatch(/\.bm-chip\n(?: {2}.*\n)*? {2}border-radius 3px/)
    expect(src).toMatch(/\.bm-chip__remove\n(?: {2}.*\n)*? {2}border 0\n(?: {2}.*\n)*? {2}background transparent/)
  })
})
