// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BmBadge from '#layers/kit/components/BmBadge.vue'
import BmDialog from '#layers/kit/components/BmDialog.vue'
import BmEmptyState from '#layers/kit/components/BmEmptyState.vue'
import BmToast from '#layers/kit/components/BmToast.vue'
import BmTooltip from '#layers/kit/components/BmTooltip.vue'

afterEach(() => { document.body.innerHTML = '' })

const key = (el, k, opts = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts })
  el.dispatchEvent(e)
  return e
}
const tick = () => new Promise(r => setTimeout(r, 0))

describe('BmDialog', () => {
  const body = '<input id="first" /><a href="#" id="link">Help</a>'
  const actions = '<button id="ok">OK</button>'
  function make(props = {}) {
    const opener = document.createElement('button')
    opener.id = 'opener'
    document.body.appendChild(opener)
    opener.focus()
    const w = mount(BmDialog, { props: { open: false, title: 'Delete folder?', ...props }, slots: { default: body, actions }, attachTo: document.body })
    return { w, opener }
  }
  const dialog = () => document.querySelector('[role="dialog"]')

  it('renders nothing while closed and a labelled modal when open', async () => {
    const { w } = make({ icon: 'warning', size: 'sm' })
    expect(dialog()).toBeNull()
    await w.setProps({ open: true })
    const d = dialog()
    expect(d.getAttribute('aria-modal')).toBe('true')
    const title = document.getElementById(d.getAttribute('aria-labelledby'))
    expect(title.textContent).toBe('Delete folder?')
    expect(d.classList.contains('bm-dialog--sm')).toBe(true)
    expect(d.querySelector('[data-icon="warning"]')).not.toBeNull()
    expect(d.querySelector('.bm-dialog__actions #ok')).not.toBeNull()
    w.unmount()
  })

  it('moves focus in on open and back to the opener on close', async () => {
    const { w, opener } = make()
    await w.setProps({ open: true })
    await tick()
    expect(document.activeElement.id).toBe('first')
    await w.setProps({ open: false })
    await tick()
    expect(document.activeElement).toBe(opener)
    w.unmount()
  })

  it('keeps Tab inside the dialog', async () => {
    const { w } = make({ open: true })
    await tick()
    const d = dialog()
    const ok = document.getElementById('ok')
    const close = d.querySelector('.bm-dialog__head button')
    ok.focus()
    const fwd = key(d, 'Tab')
    expect(fwd.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)
    const back = key(d, 'Tab', { shiftKey: true })
    expect(back.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(ok)
    document.getElementById('link').focus()
    expect(key(d, 'Tab').defaultPrevented).toBe(false)
    w.unmount()
  })

  it('emits close on Escape and on the close button', async () => {
    const { w } = make({ open: true })
    await tick()
    key(dialog(), 'Escape')
    expect(w.emitted('close')).toHaveLength(1)
    dialog().querySelector('.bm-dialog__head button').click()
    expect(w.emitted('close')).toHaveLength(2)
    expect(dialog().querySelector('.bm-dialog__head button').getAttribute('aria-label')).toBe('Close')
    w.unmount()
  })

  it('has no close button and ignores Escape when not closable', async () => {
    const { w } = make({ open: true, closable: false })
    await tick()
    expect(dialog().querySelector('.bm-dialog__head button')).toBeNull()
    key(dialog(), 'Escape')
    expect(w.emitted('close')).toBeUndefined()
    w.unmount()
  })
})

describe('BmToast', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('shows the message with a status role and closes after timeout', () => {
    const w = mount(BmToast, { props: { message: 'Moved 3 messages to Lists.IEEE.', kind: 'success', timeout: 3000 } })
    expect(w.attributes('role')).toBe('status')
    expect(w.text()).toContain('Moved 3 messages to Lists.IEEE.')
    expect(w.find('[data-icon="success"]').exists()).toBe(true)
    vi.advanceTimersByTime(2999)
    expect(w.emitted('close')).toBeUndefined()
    vi.advanceTimersByTime(1)
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('uses alert for errors and stays when timeout is 0', () => {
    const w = mount(BmToast, { props: { message: 'Send failed.', kind: 'error', timeout: 0 } })
    expect(w.attributes('role')).toBe('alert')
    vi.advanceTimersByTime(60000)
    expect(w.emitted('close')).toBeUndefined()
  })

  it('pauses while hovered', async () => {
    const w = mount(BmToast, { props: { message: 'Saved.', timeout: 2000 } })
    vi.advanceTimersByTime(1500)
    await w.trigger('mouseenter')
    vi.advanceTimersByTime(5000)
    expect(w.emitted('close')).toBeUndefined()
    await w.trigger('mouseleave')
    vi.advanceTimersByTime(1000)
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('emits action and close from its buttons, and close on Escape', async () => {
    const w = mount(BmToast, { props: { message: 'Deleted.', actionLabel: 'Undo', actionIcon: 'previous', timeout: 0 } })
    const [action, close] = w.findAll('button')
    expect(action.text()).toBe('Undo')
    expect(action.find('[data-icon="previous"]').exists()).toBe(true)
    await action.trigger('click')
    expect(w.emitted('action')).toHaveLength(1)
    expect(close.attributes('aria-label')).toBe('Dismiss')
    await close.trigger('click')
    await w.trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(2)
  })
})

describe('BmTooltip', () => {
  it('shows on focus, hides on blur and Escape, and describes its trigger', async () => {
    const w = mount(BmTooltip, { props: { text: 'Reload folders', placement: 'bottom' }, slots: { default: '<button id="t">R</button>' }, attachTo: document.body })
    const tip = w.find('[role="tooltip"]')
    const trigger = w.find('#t')
    expect(trigger.attributes('aria-describedby')).toBe(tip.attributes('id'))
    expect(tip.classes()).toContain('bm-tooltip__bubble--bottom')
    expect(tip.isVisible()).toBe(false)
    await trigger.trigger('focusin')
    expect(tip.isVisible()).toBe(true)
    await trigger.trigger('keydown', { key: 'Escape' })
    expect(tip.isVisible()).toBe(false)
    await trigger.trigger('focusin')
    await trigger.trigger('focusout')
    expect(tip.isVisible()).toBe(false)
    w.unmount()
  })

  it('shows on hover after a short delay', async () => {
    vi.useFakeTimers()
    const w = mount(BmTooltip, { props: { text: 'Hi' }, slots: { default: '<span>x</span>' }, attachTo: document.body })
    await w.trigger('mouseenter')
    expect(w.find('[role="tooltip"]').isVisible()).toBe(false)
    vi.advanceTimersByTime(300)
    await w.vm.$nextTick()
    expect(w.find('[role="tooltip"]').isVisible()).toBe(true)
    await w.trigger('mouseleave')
    expect(w.find('[role="tooltip"]').isVisible()).toBe(false)
    w.unmount()
    vi.useRealTimers()
  })
})

describe('BmBadge', () => {
  it('shows the count with an accessible label', () => {
    const w = mount(BmBadge, { props: { count: 3, label: '3 unseen', kind: 'accent' } })
    expect(w.text()).toContain('3')
    expect(w.find('.bm-badge__label').text()).toBe('3 unseen')
    expect(w.classes()).toContain('bm-badge--accent')
  })

  it('caps at max and hides zero unless showZero', async () => {
    const w = mount(BmBadge, { props: { count: 120, max: 99 } })
    expect(w.text()).toBe('99+')
    await w.setProps({ count: 0 })
    expect(w.find('.bm-badge').exists()).toBe(false)
    await w.setProps({ showZero: true })
    expect(w.text()).toBe('0')
  })
})

describe('BmEmptyState', () => {
  it('shows icon, title, text and actions', () => {
    const w = mount(BmEmptyState, {
      props: { icon: 'empty', title: 'This folder is empty', text: 'New mail shows up here.' },
      slots: { actions: '<button class="act">Check mail</button>' }
    })
    expect(w.find('[data-icon="empty"]').exists()).toBe(true)
    expect(w.text()).toContain('This folder is empty')
    expect(w.text()).toContain('New mail shows up here.')
    expect(w.find('.bm-empty-state__actions .act').exists()).toBe(true)
  })

  it('leaves out empty text and actions', () => {
    const w = mount(BmEmptyState, { props: { icon: 'inbox', title: 'No messages' } })
    expect(w.find('.bm-empty-state__text').exists()).toBe(false)
    expect(w.find('.bm-empty-state__actions').exists()).toBe(false)
  })
})
