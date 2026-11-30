// @vitest-environment happy-dom
import { mount, RouterLinkStub } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BmButton from '#layers/kit/components/BmButton.vue'
import BmIcon from '#layers/kit/components/BmIcon.vue'
import BmMenuButton from '#layers/kit/components/BmMenuButton.vue'
import BmSpinner from '#layers/kit/components/BmSpinner.vue'
import BmSortHeader from '#layers/kit/components/BmSortHeader.vue'

afterEach(() => { document.body.innerHTML = '' })

describe('BmIcon', () => {
  it('renders the lucide svg for an action name, hidden from screen readers', () => {
    const w = mount(BmIcon, { props: { name: 'reply', size: 20 } })
    const svg = w.find('svg')
    expect(svg.exists()).toBe(true)
    expect(svg.attributes('width')).toBe('20')
    expect(svg.classes().join(' ')).toContain('lucide-reply')
    expect(w.attributes('aria-hidden')).toBe('true')
    expect(w.attributes('data-icon')).toBe('reply')
  })

  it('maps an action to its lucide icon', () => {
    const w = mount(BmIcon, { props: { name: 'delete' } })
    expect(w.find('svg').classes().join(' ')).toContain('lucide-trash')
  })

  it('becomes an image with a name when title is set', () => {
    const w = mount(BmIcon, { props: { name: 'warning', title: 'Warning' } })
    expect(w.attributes('role')).toBe('img')
    expect(w.attributes('aria-label')).toBe('Warning')
    expect(w.attributes('aria-hidden')).toBeUndefined()
  })
})

describe('BmSpinner', () => {
  it('is a status with a label and a size', () => {
    const w = mount(BmSpinner, { props: { label: 'Loading mail', size: 'lg' } })
    expect(w.attributes('role')).toBe('status')
    expect(w.attributes('aria-label')).toBe('Loading mail')
    expect(w.classes()).toContain('bm-spinner--lg')
  })
})

describe('BmButton', () => {
  it('renders icon and label and emits click', async () => {
    const w = mount(BmButton, { props: { icon: 'send', label: 'Send', variant: 'primary' } })
    expect(w.element.tagName).toBe('BUTTON')
    expect(w.attributes('type')).toBe('button')
    expect(w.text()).toBe('Send')
    expect(w.attributes('title')).toBe('Send')
    expect(w.attributes('aria-label')).toBeUndefined()
    expect(w.find('[data-icon="send"]').exists()).toBe(true)
    await w.trigger('click')
    expect(w.emitted('click')).toHaveLength(1)
    expect(w.emitted('click')[0][0]).toBeInstanceOf(Event)
  })

  it('uses title as the accessible name of an icon-only button', () => {
    const w = mount(BmButton, { props: { icon: 'print', title: 'Print' } })
    expect(w.attributes('aria-label')).toBe('Print')
    expect(w.attributes('title')).toBe('Print')
    expect(w.classes()).toContain('bm-button--icon-only')
  })

  it('warns when an icon-only button has no title', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mount(BmButton, { props: { icon: 'print' } })
    expect(warn).toHaveBeenCalled()
  })

  it('does not emit click when disabled or busy', async () => {
    const d = mount(BmButton, { props: { icon: 'send', label: 'Send', disabled: true } })
    expect(d.attributes('disabled')).toBeDefined()
    await d.trigger('click')
    expect(d.emitted('click')).toBeUndefined()

    const b = mount(BmButton, { props: { icon: 'send', label: 'Send', busy: true } })
    expect(b.attributes('aria-busy')).toBe('true')
    expect(b.find('[role="status"]').exists()).toBe(true)
    expect(b.find('[data-icon="send"]').exists()).toBe(false)
    await b.trigger('click')
    expect(b.emitted('click')).toBeUndefined()
  })

  it('prefers title over label for the tooltip', () => {
    const w = mount(BmButton, { props: { icon: 'flag', label: 'Flag', title: 'Flag: mark as important' } })
    expect(w.attributes('title')).toBe('Flag: mark as important')
    expect(w.attributes('aria-label')).toBeUndefined()
  })

  it('sets aria-pressed only for toggle buttons', async () => {
    const plain = mount(BmButton, { props: { icon: 'flag', label: 'Flag' } })
    expect(plain.attributes('aria-pressed')).toBeUndefined()
    const t = mount(BmButton, { props: { icon: 'flag', label: 'Flag', pressed: false } })
    expect(t.attributes('aria-pressed')).toBe('false')
    await t.setProps({ pressed: true })
    expect(t.attributes('aria-pressed')).toBe('true')
  })

  it('supports submit type', () => {
    const w = mount(BmButton, { props: { icon: 'save', label: 'Save', type: 'submit' } })
    expect(w.attributes('type')).toBe('submit')
  })

  it('draws every variant the same: variant adds no class; sm only adds its height class', () => {
    const plain = mount(BmButton, { props: { icon: 'save', label: 'Save' } }).classes()
    for (const variant of ['default', 'primary', 'danger', 'ghost']) {
      const w = mount(BmButton, { props: { icon: 'save', label: 'Save', variant } })
      expect(w.classes(), variant).toEqual(plain)
      const sm = mount(BmButton, { props: { icon: 'save', label: 'Save', variant, size: 'sm' } })
      expect(sm.classes(), `${variant} sm`).toEqual([...plain, 'bm-button--sm'])
      expect(sm.find('svg').attributes('width'), 'sm icon').toBe('16')
    }
  })

  it('with to is a router link with the button look, pressed on its route', async () => {
    const w = mount(BmButton, {
      props: { icon: 'compose', label: 'Compose', to: '/compose' },
      global: { stubs: { RouterLink: RouterLinkStub } }
    })
    const link = w.findComponent(RouterLinkStub)
    expect(link.exists()).toBe(true)
    expect(link.props('to')).toBe('/compose')
    expect(w.element.tagName).toBe('A')
    expect(w.classes()).toContain('bm-button')
    expect(w.attributes('title')).toBe('Compose')
    expect(w.attributes('type')).toBeUndefined()
    expect(w.attributes('aria-pressed')).toBeUndefined()
    expect(w.attributes('active-class') ?? link.vm.$attrs['active-class'] ?? link.props('activeClass')).toBe('bm-button--pressed')
    await w.trigger('click')
    expect(w.emitted('click')).toHaveLength(1)
  })

  it('with to but disabled is a disabled button', () => {
    const w = mount(BmButton, {
      props: { icon: 'compose', label: 'Compose', to: '/compose', disabled: true },
      global: { stubs: { RouterLink: RouterLinkStub } }
    })
    expect(w.element.tagName).toBe('BUTTON')
    expect(w.attributes('disabled')).toBeDefined()
  })

  it('keeps the label in the button for the phone compact mode', () => {
    const w = mount(BmButton, { props: { icon: 'reply', label: 'Reply' } })
    expect(w.find('.bm-button__label').text()).toBe('Reply')
    expect(w.attributes('title')).toBe('Reply')
  })
})

describe('BmMenuButton', () => {
  const items = [
    { id: 'INBOX', label: 'INBOX' },
    { id: 'Lists', label: 'Lists', disabled: true },
    { id: 'Lists.IEEE', label: 'IEEE', level: 1 },
    { id: 'Trash', label: 'Trash', checked: true }
  ]
  const make = () => mount(BmMenuButton, { props: { icon: 'move', label: 'Move to', items }, attachTo: document.body })

  it('opens on click and picks with the mouse', async () => {
    const w = make()
    const trigger = w.find('button')
    expect(trigger.attributes('aria-haspopup')).toBe('menu')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    await trigger.trigger('click')
    expect(trigger.attributes('aria-expanded')).toBe('true')
    const lis = w.findAll('[role="menuitem"]')
    expect(lis).toHaveLength(4)
    expect(lis[1].attributes('aria-disabled')).toBe('true')
    expect(lis[3].find('.bm-menu__sr').text()).toBe(', current')
    expect(lis[3].find('svg').exists()).toBe(true)
    expect(lis[2].attributes('style')).toContain('padding-left: 1.6rem')
    await lis[1].trigger('click')
    expect(w.emitted('select')).toBeUndefined()
    await lis[2].trigger('click')
    expect(w.emitted('select')).toEqual([['Lists.IEEE']])
    expect(w.find('[role="menu"]').exists()).toBe(false)
    w.unmount()
  })

  it('moves with arrow keys, skips disabled items and picks with Enter', async () => {
    const w = make()
    await w.find('button').trigger('keydown', { key: 'ArrowDown' })
    await w.vm.$nextTick()
    const menu = w.find('[role="menu"]')
    // Opens on the checked item.
    expect(document.activeElement.textContent).toContain('Trash')
    await menu.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement.textContent).toContain('INBOX')
    await menu.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement.textContent).toContain('IEEE')
    await menu.trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement.textContent).toContain('INBOX')
    await menu.trigger('keydown', { key: 'End' })
    expect(document.activeElement.textContent).toContain('Trash')
    await menu.trigger('keydown', { key: 'Home' })
    await menu.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('select')).toEqual([['INBOX']])
    w.unmount()
  })

  it('closes on Escape and returns focus to the trigger', async () => {
    const w = make()
    await w.find('button').trigger('click')
    await w.vm.$nextTick()
    await w.find('[role="menu"]').trigger('keydown', { key: 'Escape' })
    await w.vm.$nextTick()
    expect(w.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(w.find('button').element)
    expect(w.emitted('select')).toBeUndefined()
    w.unmount()
  })

  it('jumps by typed letters', async () => {
    const w = make()
    await w.find('button').trigger('click')
    await w.vm.$nextTick()
    await w.find('[role="menu"]').trigger('keydown', { key: 'i' })
    expect(document.activeElement.textContent).toContain('INBOX')
    w.unmount()
  })

  it('does not open when disabled', async () => {
    const w = mount(BmMenuButton, { props: { icon: 'move', label: 'Move to', items, disabled: true } })
    await w.find('button').trigger('keydown', { key: 'ArrowDown' })
    expect(w.find('[role="menu"]').exists()).toBe(false)
  })

  it('closes on a click outside', async () => {
    const w = make()
    await w.find('button').trigger('click')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await w.vm.$nextTick()
    expect(w.find('[role="menu"]').exists()).toBe(false)
    w.unmount()
  })
})

describe('BmSortHeader', () => {
  it('shows the label, an arrow only on the sorted column, and emits sort', async () => {
    const w = mount(BmSortHeader, { props: { label: 'Subject', title: 'Sort by Subject' } })
    expect(w.element.tagName).toBe('BUTTON')
    expect(w.attributes('type')).toBe('button')
    expect(w.text()).toBe('Subject')
    expect(w.attributes('title')).toBe('Sort by Subject')
    expect(w.find('.bm-icon').exists()).toBe(false)
    expect(w.classes()).not.toContain('bm-sort-header--sorted')
    await w.setProps({ direction: 'asc' })
    expect(w.find('[data-icon="moveUp"]').exists()).toBe(true)
    expect(w.attributes('data-sorted')).toBe('asc')
    expect(w.classes()).toContain('bm-sort-header--sorted')
    await w.setProps({ direction: 'desc' })
    expect(w.find('[data-icon="moveDown"]').exists()).toBe(true)
    await w.trigger('click')
    expect(w.emitted('sort')).toHaveLength(1)
  })

  it('align end marks a right-aligned column (arrow before the label)', async () => {
    const w = mount(BmSortHeader, { props: { label: 'Date', title: 'Sort by Date', direction: 'desc' } })
    expect(w.classes()).not.toContain('bm-sort-header--end')
    await w.setProps({ align: 'end' })
    expect(w.classes()).toContain('bm-sort-header--end')
  })
})
