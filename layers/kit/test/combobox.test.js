// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import BmCombobox from '#layers/kit/components/BmCombobox.vue'
import { cleanLocal, matchEntry } from '#layers/kit/lib/address.js'

afterEach(() => { document.body.innerHTML = '' })

const entries = [
  { value: 'joe@example.com', label: 'Jo Example' },
  { value: '*@jo.example.com', label: 'Any name', hint: 'Type the name before the @.' },
  { value: 'jo@example.org', label: 'Work' }
]
const make = (props = {}) => mount(BmCombobox, { props: { label: 'From', entries, ...props }, attachTo: document.body })
const last = w => w.emitted('update:modelValue')?.at(-1)?.[0]

describe('address helpers', () => {
  it('matches fixed and wildcard entries', () => {
    expect(matchEntry(entries, 'joe@example.com')).toEqual({ index: 0, local: '' })
    expect(matchEntry(entries, 'JOE@example.com')).toEqual({ index: 0, local: '' })
    expect(matchEntry(entries, 'ieee@jo.example.com')).toEqual({ index: 1, local: 'ieee' })
    expect(matchEntry(entries, '*@jo.example.com')).toEqual({ index: 1, local: '' })
    expect(matchEntry(entries, 'x@other.com')).toBeNull()
    expect(matchEntry(entries, '')).toBeNull()
  })

  it('keeps only the name part', () => {
    expect(cleanLocal('Bob Smith')).toBe('BobSmith')
    expect(cleanLocal('bob@jo.example.com')).toBe('bob')
    expect(cleanLocal('a.b+c')).toBe('a.b+c')
  })
})

describe('BmCombobox', () => {
  it('shows a fixed entry read-only', () => {
    const w = make({ modelValue: 'joe@example.com' })
    const input = w.find('input')
    expect(input.attributes('role')).toBe('combobox')
    expect(input.element.value).toBe('joe@example.com')
    expect(input.attributes('readonly')).toBeDefined()
    expect(w.find('.bm-combobox__suffix').exists()).toBe(false)
    w.unmount()
  })

  it('shows a wildcard address as a name field plus a fixed @domain', () => {
    const w = make({ modelValue: 'ieee@jo.example.com' })
    const input = w.find('input')
    expect(input.element.value).toBe('ieee')
    expect(input.attributes('readonly')).toBeUndefined()
    expect(w.find('.bm-combobox__suffix').text()).toBe('@jo.example.com')
    expect(input.attributes('aria-describedby')).toContain('-suffix')
    w.unmount()
  })

  it('opens with ArrowDown, moves and picks with Enter', async () => {
    const w = make({ modelValue: 'joe@example.com' })
    const input = w.find('input')
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(input.attributes('aria-expanded')).toBe('true')
    const options = w.findAll('[role="option"]')
    expect(options).toHaveLength(3)
    expect(options[0].attributes('aria-selected')).toBe('true')
    expect(input.attributes('aria-activedescendant')).toBe(options[0].attributes('id'))
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(input.attributes('aria-activedescendant')).toBe(options[2].attributes('id'))
    await input.trigger('keydown', { key: 'Enter' })
    expect(last(w)).toBe('jo@example.org')
    expect(w.emitted('select')).toEqual([[2]])
    expect(input.attributes('aria-expanded')).toBe('false')
    w.unmount()
  })

  it('picking a wildcard entry selects the empty name part and emits ""', async () => {
    const w = make({ modelValue: 'joe@example.com' })
    const input = w.find('input')
    await input.trigger('click')
    await w.findAll('[role="option"]')[1].trigger('click')
    await w.vm.$nextTick()
    expect(last(w)).toBe('')
    expect(w.emitted('select')).toEqual([[1]])
    expect(document.activeElement).toBe(input.element)
    expect(input.attributes('readonly')).toBeUndefined()
    w.unmount()
  })

  it('emits the complete address as the user types the name', async () => {
    const w = make({ modelValue: '*@jo.example.com' })
    const input = w.find('input')
    await input.setValue('ieee')
    expect(last(w)).toBe('ieee@jo.example.com')
    await input.setValue('')
    expect(last(w)).toBe('')
    w.unmount()
  })

  it('allows no free text: drops @ and anything after it, and spaces', async () => {
    const w = make({ modelValue: 'a@jo.example.com' })
    const input = w.find('input')
    const at = new KeyboardEvent('keydown', { key: '@', cancelable: true, bubbles: true })
    input.element.dispatchEvent(at)
    expect(at.defaultPrevented).toBe(true)
    await input.setValue('bob smith@evil.com')
    expect(input.element.value).toBe('bobsmith')
    expect(last(w)).toBe('bobsmith@jo.example.com')
    w.unmount()
  })

  it('ignores typing on a fixed entry', async () => {
    const w = make({ modelValue: 'joe@example.com' })
    await w.find('input').setValue('typed')
    expect(w.find('input').element.value).toBe('joe@example.com')
    expect(w.emitted('update:modelValue')).toBeUndefined()
    w.unmount()
  })

  it('closes on Escape without picking', async () => {
    const w = make({ modelValue: 'joe@example.com' })
    const input = w.find('input')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Escape' })
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(w.emitted('update:modelValue')).toBeUndefined()
    w.unmount()
  })

  it('opens and closes with Alt+ArrowDown and Alt+ArrowUp, Home and End move', async () => {
    const w = make({ modelValue: 'joe@example.com' })
    const input = w.find('input')
    await input.trigger('keydown', { key: 'ArrowDown', altKey: true })
    expect(input.attributes('aria-expanded')).toBe('true')
    await input.trigger('keydown', { key: 'End' })
    expect(input.attributes('aria-activedescendant')).toMatch(/-opt-2$/)
    await input.trigger('keydown', { key: 'Home' })
    expect(input.attributes('aria-activedescendant')).toMatch(/-opt-0$/)
    await input.trigger('keydown', { key: 'ArrowUp', altKey: true })
    expect(input.attributes('aria-expanded')).toBe('false')
    w.unmount()
  })

  it('jumps to an entry by its first letter on a fixed entry', async () => {
    const w = make({ modelValue: 'joe@example.com' })
    const input = w.find('input')
    await input.trigger('keydown', { key: 'w' })
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(input.attributes('aria-activedescendant')).toMatch(/-opt-2$/)
    w.unmount()
  })

  it('follows modelValue changes from the parent', async () => {
    const w = make({ modelValue: 'joe@example.com' })
    await w.setProps({ modelValue: 'list@jo.example.com' })
    expect(w.find('input').element.value).toBe('list')
    await w.setProps({ modelValue: '' })
    expect(w.find('input').element.value).toBe('')
    expect(w.find('.bm-combobox__suffix').exists()).toBe(true)
    await w.setProps({ modelValue: 'nobody@else.com' })
    expect(w.find('input').element.value).toBe('')
    expect(w.find('.bm-combobox__suffix').exists()).toBe(false)
    w.unmount()
  })

  it('re-reads modelValue when the entries change', async () => {
    const w = make({ modelValue: 'x@new.org' })
    expect(w.find('input').element.value).toBe('')
    await w.setProps({ entries: [...entries, { value: '*@new.org', label: 'New' }] })
    expect(w.find('input').element.value).toBe('x')
    expect(w.find('.bm-combobox__suffix').text()).toBe('@new.org')
    w.unmount()
  })

  it('keeps a picked wildcard entry when the parent rebuilds entries', async () => {
    // Like compose's From field: entries are a computed that changes on pick.
    const Parent = {
      components: { BmCombobox },
      data: () => ({ value: 'joe@example.com', index: 0 }),
      computed: {
        list() { return entries.map((e, i) => ({ ...e, hint: i === this.index ? 'Picked' : '' })) }
      },
      template: '<BmCombobox label="From" :entries="list" v-model="value" @select="index = $event" />'
    }
    const p = mount(Parent, { attachTo: document.body })
    const input = p.find('input')
    await input.trigger('click')
    await p.findAll('[role="option"]')[1].trigger('click')
    await p.vm.$nextTick()
    expect(p.vm.value).toBe('')
    expect(p.vm.index).toBe(1)
    expect(p.find('.bm-combobox__suffix').text()).toBe('@jo.example.com')
    expect(input.attributes('readonly')).toBeUndefined()
    await input.setValue('ieee')
    expect(p.vm.value).toBe('ieee@jo.example.com')
    p.unmount()
  })

  it('shows label, value and hint in the list; links hint and error', async () => {
    const w = make({ hint: 'Your addresses.', error: 'Pick an address.', id: 'from' })
    const input = w.find('input')
    expect(input.attributes('aria-describedby')).toBe('from-hint from-error')
    expect(input.attributes('aria-invalid')).toBe('true')
    await input.trigger('keydown', { key: 'ArrowDown' })
    const opt = w.findAll('[role="option"]')[1]
    expect(opt.text()).toContain('Any name')
    expect(opt.text()).toContain('*@jo.example.com')
    expect(opt.text()).toContain('Type the name before the @.')
    w.unmount()
  })

  it('exposes focus and does nothing when disabled', async () => {
    const w = make({ modelValue: 'joe@example.com', disabled: true })
    await w.find('input').trigger('keydown', { key: 'ArrowDown' })
    expect(w.find('input').attributes('aria-expanded')).toBe('false')
    await w.setProps({ disabled: false })
    w.vm.focus()
    expect(document.activeElement).toBe(w.find('input').element)
    w.unmount()
  })
})
