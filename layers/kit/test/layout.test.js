// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import BmSplitPane from '#layers/kit/components/BmSplitPane.vue'
import BmTabs from '#layers/kit/components/BmTabs.vue'

afterEach(() => { document.body.innerHTML = '' })

describe('BmSplitPane', () => {
  const slots = { pane1: '<nav>Folders</nav>', pane2: '<main>List</main>', pane3: '<article>Reader</article>' }

  it('lays out three panes from two sizes', () => {
    const w = mount(BmSplitPane, { props: { sizes: [200, 400] }, slots })
    const panes = w.findAll('.bm-split-pane__pane')
    expect(panes).toHaveLength(3)
    expect(panes[0].attributes('style')).toContain('200px')
    expect(panes[1].attributes('style')).toContain('400px')
    expect(panes[2].text()).toBe('Reader')
    const seps = w.findAll('[role="separator"]')
    expect(seps).toHaveLength(2)
    expect(seps[0].attributes('aria-valuenow')).toBe('200')
    expect(seps[0].attributes('aria-label')).toBe('Resize')
    expect(seps[0].attributes('tabindex')).toBe('0')
  })

  it('lays out two panes from one size', () => {
    const w = mount(BmSplitPane, { props: { sizes: [250], label: 'Resize folders' }, slots })
    expect(w.findAll('.bm-split-pane__pane')).toHaveLength(2)
    expect(w.find('[role="separator"]').attributes('aria-label')).toBe('Resize folders')
  })

  it('resizes with arrow keys, Shift for big steps, Home to min', async () => {
    const w = mount(BmSplitPane, { props: { sizes: [200, 400], min: 120 }, slots })
    const sep = w.findAll('[role="separator"]')[1]
    await sep.trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('update:sizes').at(-1)[0]).toEqual([200, 416])
    await sep.trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    expect(w.emitted('update:sizes').at(-1)[0]).toEqual([200, 352])
    await sep.trigger('keydown', { key: 'Home' })
    expect(w.emitted('update:sizes').at(-1)[0]).toEqual([200, 120])
    const n = w.emitted('update:sizes').length
    await sep.trigger('keydown', { key: 'ArrowLeft' })
    expect(w.emitted('update:sizes')).toHaveLength(n)
  })

  it('drags and emits once when the drag ends', async () => {
    const w = mount(BmSplitPane, { props: { sizes: [200] }, slots, attachTo: document.body })
    const sep = w.find('[role="separator"]')
    await sep.trigger('pointerdown', { clientX: 300, button: 0 })
    window.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 350 }))
    window.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 380 }))
    await w.vm.$nextTick()
    expect(w.find('.bm-split-pane__pane').attributes('style')).toContain('280px')
    expect(w.emitted('update:sizes')).toBeUndefined()
    window.dispatchEvent(new Event('pointerup'))
    expect(w.emitted('update:sizes')).toEqual([[[280]]])
    window.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 500 }))
    expect(w.emitted('update:sizes')).toHaveLength(1)
    w.unmount()
  })

  it('keeps panes at least min wide while dragging', async () => {
    const w = mount(BmSplitPane, { props: { sizes: [200], min: 150 }, slots, attachTo: document.body })
    await w.find('[role="separator"]').trigger('pointerdown', { clientX: 300, button: 0 })
    window.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 0 }))
    window.dispatchEvent(new Event('pointerup'))
    expect(w.emitted('update:sizes')).toEqual([[[150]]])
    w.unmount()
  })

  it('follows new sizes from the parent', async () => {
    const w = mount(BmSplitPane, { props: { sizes: [200] }, slots })
    await w.setProps({ sizes: [320] })
    expect(w.find('[role="separator"]').attributes('aria-valuenow')).toBe('320')
  })
})

describe('BmTabs', () => {
  const tabs = [
    { id: 'identities', label: 'Identities', icon: 'identities' },
    { id: 'display', label: 'Display' },
    { id: 'password', label: 'Password', icon: 'password' }
  ]
  const make = (props = {}) => mount(BmTabs, {
    props: { modelValue: 'display', tabs, label: 'Options', ...props },
    slots: { default: '<p class="panel">Panel</p>' },
    attachTo: document.body
  })

  it('marks the active tab and links it to the panel', () => {
    const w = make()
    const list = w.find('[role="tablist"]')
    expect(list.attributes('aria-label')).toBe('Options')
    expect(list.attributes('aria-orientation')).toBe('horizontal')
    const t = w.findAll('[role="tab"]')
    expect(t.map(x => x.attributes('aria-selected'))).toEqual(['false', 'true', 'false'])
    expect(t.map(x => x.attributes('tabindex'))).toEqual(['-1', '0', '-1'])
    const panel = w.find('[role="tabpanel"]')
    expect(panel.attributes('aria-labelledby')).toBe(t[1].attributes('id'))
    expect(t[1].attributes('aria-controls')).toBe(panel.attributes('id'))
    expect(panel.find('.panel').exists()).toBe(true)
    expect(t[0].find('[data-icon="identities"]').exists()).toBe(true)
    w.unmount()
  })

  it('activates on click', async () => {
    const w = make()
    await w.findAll('[role="tab"]')[2].trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([['password']])
    await w.findAll('[role="tab"]')[1].trigger('click')
    expect(w.emitted('update:modelValue')).toHaveLength(1)
    w.unmount()
  })

  it('moves with Left, Right, Home and End and wraps around', async () => {
    const w = make()
    const list = w.find('[role="tablist"]')
    await list.trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('update:modelValue').at(-1)).toEqual(['password'])
    expect(document.activeElement.textContent).toContain('Password')
    await w.setProps({ modelValue: 'password' })
    await list.trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('update:modelValue').at(-1)).toEqual(['identities'])
    await list.trigger('keydown', { key: 'End' })
    expect(w.emitted('update:modelValue').length).toBe(2)
    await list.trigger('keydown', { key: 'Home' })
    expect(w.emitted('update:modelValue').at(-1)).toEqual(['identities'])
    await w.setProps({ modelValue: 'identities' })
    await list.trigger('keydown', { key: 'ArrowLeft' })
    expect(w.emitted('update:modelValue').at(-1)).toEqual(['password'])
    w.unmount()
  })

  it('uses Up and Down when vertical', async () => {
    const w = make({ orientation: 'vertical' })
    const list = w.find('[role="tablist"]')
    expect(list.attributes('aria-orientation')).toBe('vertical')
    await list.trigger('keydown', { key: 'ArrowRight' })
    expect(w.emitted('update:modelValue')).toBeUndefined()
    await list.trigger('keydown', { key: 'ArrowDown' })
    expect(w.emitted('update:modelValue')).toEqual([['password']])
    await list.trigger('keydown', { key: 'ArrowUp' })
    expect(w.emitted('update:modelValue').at(-1)).toEqual(['identities'])
    w.unmount()
  })
})
