// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import BmVirtualList from '#layers/kit/components/BmVirtualList.vue'

afterEach(() => { document.body.innerHTML = '' })

const items = n => Array.from({ length: n }, (_, i) => ({ id: i + 1, subject: `Message ${i + 1}` }))
const slot = '<template #default="{ item, index, selected, active }"><span class="row" :data-sel="selected" :data-act="active">{{ index }}:{{ item.subject }}</span></template>'

function make(props = {}, extra = {}) {
  return mount(BmVirtualList, {
    props: { items: items(200), itemHeight: 20, label: 'Messages', ...props },
    slots: { default: slot, ...extra },
    attachTo: document.body
  })
}

// v-model:selected, like a parent would.
async function keep(w) {
  const sel = w.emitted('update:selected')?.at(-1)?.[0]
  if (sel) await w.setProps({ selected: sel })
  return sel
}

describe('BmVirtualList', () => {
  it('is a labelled multi-select listbox that renders only rows in range', () => {
    const w = make({ overscan: 5 })
    const root = w.find('[role="listbox"]')
    expect(root.attributes('aria-label')).toBe('Messages')
    expect(root.attributes('aria-multiselectable')).toBe('true')
    expect(root.attributes('tabindex')).toBe('0')
    const rows = w.findAll('[role="option"]')
    // happy-dom has no layout: 600px fallback viewport / 20px + overscan.
    expect(rows.length).toBe(35)
    expect(rows[0].attributes('aria-setsize')).toBe('200')
    expect(rows[3].attributes('style')).toContain('top: 60px')
    expect(w.find('.bm-virtual-list__spacer').attributes('style')).toContain('height: 4000px')
    w.unmount()
  })

  it('passes item, index, selected and active to the row slot', () => {
    const w = make({ selected: [2], active: 3 })
    const rows = w.findAll('.row')
    expect(rows[1].text()).toBe('1:Message 2')
    expect(rows[1].attributes('data-sel')).toBe('true')
    expect(rows[2].attributes('data-act')).toBe('true')
    expect(w.findAll('[role="option"]')[1].attributes('aria-selected')).toBe('true')
    w.unmount()
  })

  it('click selects one row; double click opens it', async () => {
    const w = make()
    const rows = w.findAll('[role="option"]')
    await rows[4].trigger('click')
    expect(w.emitted('update:selected')).toEqual([[[5]]])
    expect(w.emitted('open')).toBeUndefined()
    await rows[4].trigger('dblclick')
    expect(w.emitted('open')).toEqual([[5]])
    w.unmount()
  })

  it('Ctrl click toggles and Shift click selects a range', async () => {
    const w = make()
    const row = i => w.findAll('[role="option"]')[i]
    await row(1).trigger('click')
    await keep(w)
    await row(3).trigger('click', { ctrlKey: true })
    expect(await keep(w)).toEqual([2, 4])
    await row(1).trigger('click', { metaKey: true })
    expect(await keep(w)).toEqual([4])
    await row(6).trigger('click', { shiftKey: true })
    // Ctrl click moved the anchor to row 2.
    expect(await keep(w)).toEqual([2, 3, 4, 5, 6, 7])
    w.unmount()
  })

  it('arrow keys move and select, Shift extends, Enter opens', async () => {
    const w = make()
    const list = w.find('[role="listbox"]')
    await list.trigger('focus')
    await list.trigger('keydown', { key: 'ArrowDown' })
    expect(await keep(w)).toEqual([2])
    await list.trigger('keydown', { key: 'ArrowDown' })
    expect(await keep(w)).toEqual([3])
    await list.trigger('keydown', { key: 'ArrowDown', shiftKey: true })
    await list.trigger('keydown', { key: 'ArrowDown', shiftKey: true })
    expect(await keep(w)).toEqual([3, 4, 5])
    await list.trigger('keydown', { key: 'ArrowUp' })
    expect(await keep(w)).toEqual([4])
    expect(list.attributes('aria-activedescendant')).toMatch(/-row-3$/)
    await list.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('open')).toEqual([[4]])
    w.unmount()
  })

  it('Ctrl moves without selecting; Space toggles; Ctrl+A selects all', async () => {
    const w = make({ items: items(5) })
    const list = w.find('[role="listbox"]')
    await list.trigger('keydown', { key: 'ArrowDown' })
    await keep(w)
    const before = w.emitted('update:selected').length
    await list.trigger('keydown', { key: 'ArrowDown', ctrlKey: true })
    await list.trigger('keydown', { key: 'ArrowDown', ctrlKey: true })
    expect(w.emitted('update:selected').length).toBe(before)
    await list.trigger('keydown', { key: ' ', ctrlKey: true })
    expect(await keep(w)).toEqual([2, 4])
    await list.trigger('keydown', { key: ' ' })
    expect(await keep(w)).toEqual([2])
    await list.trigger('keydown', { key: 'a', ctrlKey: true })
    expect(await keep(w)).toEqual([1, 2, 3, 4, 5])
    w.unmount()
  })

  it('Home, End and Page keys jump and scroll the cursor into view', async () => {
    const w = make()
    const list = w.find('[role="listbox"]')
    await list.trigger('keydown', { key: 'End' })
    expect(await keep(w)).toEqual([200])
    expect(list.element.scrollTop).toBeGreaterThan(0)
    expect(w.find('[role="option"][aria-selected="true"]').text()).toContain('Message 200')
    await list.trigger('keydown', { key: 'Home' })
    expect(await keep(w)).toEqual([1])
    expect(list.element.scrollTop).toBe(0)
    await list.trigger('keydown', { key: 'PageDown' })
    expect((await keep(w))[0]).toBeGreaterThan(10)
    w.unmount()
  })

  it('renders later rows after a scroll', async () => {
    const w = make({ overscan: 2 })
    const list = w.find('[role="listbox"]')
    list.element.scrollTop = 2000
    await list.trigger('scroll')
    const first = w.findAll('.row')[0].text()
    expect(first).toBe('98:Message 99')
    w.unmount()
  })

  it('emits reachEnd once per length when the end comes into range', async () => {
    const w = make({ items: items(10) })
    expect(w.emitted('reachEnd')).toHaveLength(1)
    await w.find('[role="listbox"]').trigger('scroll')
    expect(w.emitted('reachEnd')).toHaveLength(1)
    await w.setProps({ items: items(20) })
    await w.vm.$nextTick()
    expect(w.emitted('reachEnd')).toHaveLength(2)

    const long = make()
    expect(long.emitted('reachEnd')).toBeUndefined()
    long.vm.scrollToKey(200)
    expect(long.emitted('reachEnd')).toHaveLength(1)
    w.unmount()
    long.unmount()
  })

  it('scrollToKey and a new active key bring the row into view', async () => {
    const w = make()
    w.vm.scrollToKey(150)
    await w.vm.$nextTick()
    expect(w.findAll('.row').some(r => r.text().startsWith('149:'))).toBe(true)
    await w.setProps({ active: 60 })
    expect(w.findAll('.row').some(r => r.text().startsWith('59:'))).toBe(true)
    w.unmount()
  })

  it('uses itemKey and shows the empty slot', async () => {
    const w = mount(BmVirtualList, {
      props: { items: [{ uid: 7 }, { uid: 9 }], itemKey: 'uid', itemHeight: 20, label: 'List' },
      slots: { default: '<template #default="{ item }">{{ item.uid }}</template>', empty: '<p class="none">Empty</p>' }
    })
    await w.findAll('[role="option"]')[1].trigger('click')
    expect(w.emitted('update:selected')).toEqual([[[9]]])
    await w.setProps({ items: [] })
    expect(w.find('.none').exists()).toBe(true)
    expect(w.find('[role="option"]').exists()).toBe(false)
  })
})
