// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import BmCheckbox from '#layers/kit/components/BmCheckbox.vue'
import BmCombobox from '#layers/kit/components/BmCombobox.vue'
import BmInput from '#layers/kit/components/BmInput.vue'
import BmSelect from '#layers/kit/components/BmSelect.vue'
import BmTextarea from '#layers/kit/components/BmTextarea.vue'

afterEach(() => { document.body.innerHTML = '' })

describe('BmInput', () => {
  it('links label, hint and error to the input', () => {
    const w = mount(BmInput, { props: { label: 'To', hint: 'Commas between addresses.', error: 'Bad address.', id: 'to' } })
    const input = w.find('input')
    expect(w.find('label').attributes('for')).toBe('to')
    expect(w.find('label').text()).toBe('To')
    expect(input.attributes('id')).toBe('to')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(input.attributes('aria-describedby')).toBe('to-hint to-error')
    expect(w.find('#to-hint').text()).toBe('Commas between addresses.')
    expect(w.find('#to-error').text()).toBe('Bad address.')
  })

  it('generates an id and can hide the label for screen readers only', () => {
    const w = mount(BmInput, { props: { label: 'Search', hideLabel: true } })
    const id = w.find('input').attributes('id')
    expect(id).toMatch(/^bm-input-\d+$/)
    expect(w.find('label').attributes('for')).toBe(id)
    expect(w.find('label').classes()).toContain('bm-field__label--hidden')
    expect(w.find('input').attributes('aria-describedby')).toBeUndefined()
  })

  it('emits update:modelValue, enter and blur', async () => {
    const w = mount(BmInput, { props: { label: 'Subject', modelValue: 'Hi' } })
    const input = w.find('input')
    expect(input.element.value).toBe('Hi')
    await input.setValue('Hello')
    expect(w.emitted('update:modelValue')).toEqual([['Hello']])
    await input.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('enter')).toHaveLength(1)
    await input.trigger('blur')
    expect(w.emitted('blur')).toHaveLength(1)
  })

  it('has no clear button unless clearable', () => {
    const w = mount(BmInput, { props: { label: 'Search', modelValue: 'x' } })
    expect(w.find('.bm-input__clear').exists()).toBe(false)
  })

  it('clears with the X, which works only when there is text', async () => {
    const w = mount(BmInput, { props: { label: 'Search', type: 'search', clearable: true, modelValue: '' }, attachTo: document.body })
    const x = () => w.find('.bm-input__clear')
    expect(x().attributes('disabled')).toBeDefined()
    expect(x().attributes('aria-label')).toBe('Clear')
    expect(x().attributes('type')).toBe('button')
    await w.setProps({ modelValue: 'apples' })
    expect(x().attributes('disabled')).toBeUndefined()
    await x().trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([['']])
    expect(document.activeElement).toBe(w.find('input').element)
    await w.setProps({ readonly: true })
    expect(x().attributes('disabled')).toBeDefined()
  })

  it('passes type, autocomplete, multiple and limits to the input', () => {
    const w = mount(BmInput, {
      props: { label: 'Cc', type: 'email', multiple: true, autocomplete: 'email', maxlength: 200, required: true, readonly: true, placeholder: 'a@b.c', name: 'cc', icon: 'user' }
    })
    const a = w.find('input').attributes()
    expect(a.type).toBe('email')
    expect(a.autocomplete).toBe('email')
    expect(a.multiple).toBeDefined()
    expect(a.maxlength).toBe('200')
    expect(a.required).toBeDefined()
    expect(a.readonly).toBeDefined()
    expect(a.placeholder).toBe('a@b.c')
    expect(a.name).toBe('cc')
    expect(w.find('[data-icon="user"]').exists()).toBe(true)
  })

  it('defaults autocomplete to off and ignores multiple on text', () => {
    const w = mount(BmInput, { props: { label: 'Name', multiple: true } })
    expect(w.find('input').attributes('autocomplete')).toBe('off')
    expect(w.find('input').attributes('multiple')).toBeUndefined()
  })

  it('exposes focus and select', () => {
    const w = mount(BmInput, { props: { label: 'Name', modelValue: 'Joe' }, attachTo: document.body })
    w.vm.focus()
    expect(document.activeElement).toBe(w.find('input').element)
    w.vm.select()
    w.unmount()
  })
})

describe('BmTextarea', () => {
  it('emits text and sets rows, monospace and disabled', async () => {
    const w = mount(BmTextarea, { props: { label: 'Body', rows: 10, monospace: true, disabled: true } })
    const ta = w.find('textarea')
    expect(ta.attributes('rows')).toBe('10')
    expect(ta.classes()).toContain('bm-textarea__control--mono')
    expect(ta.attributes('disabled')).toBeDefined()
    await w.setProps({ disabled: false })
    await ta.setValue('Line 1\nLine 2')
    expect(w.emitted('update:modelValue')).toEqual([['Line 1\nLine 2']])
    await ta.trigger('blur')
    expect(w.emitted('blur')).toHaveLength(1)
  })

  it('exposes focus, setSelection and getSelection', () => {
    const w = mount(BmTextarea, { props: { label: 'Body', modelValue: 'Hello world' }, attachTo: document.body })
    w.vm.setSelection(6, 11)
    expect(document.activeElement).toBe(w.find('textarea').element)
    expect(w.vm.getSelection()).toEqual({ start: 6, end: 11 })
    w.vm.setSelection(3)
    expect(w.vm.getSelection()).toEqual({ start: 3, end: 3 })
    w.unmount()
  })

  it('autosize sets a height on input', async () => {
    const w = mount(BmTextarea, { props: { label: 'Body', autosize: true } })
    const ta = w.find('textarea')
    expect(ta.classes()).toContain('bm-textarea__control--auto')
    await ta.setValue('a\nb\nc')
    expect(ta.element.style.height).not.toBe('')
  })
})

describe('BmCheckbox', () => {
  it('toggles with its label and emits a boolean', async () => {
    const w = mount(BmCheckbox, { props: { label: 'Show HTML', modelValue: false, hint: 'Plain text when off.' } })
    const input = w.find('input[type="checkbox"]')
    expect(w.find('label').attributes('for')).toBe(input.attributes('id'))
    expect(input.attributes('aria-describedby')).toBe(input.attributes('id') + '-hint')
    await input.setValue(true)
    expect(w.emitted('update:modelValue')).toEqual([[true]])
  })

  it('reflects modelValue, indeterminate and disabled', async () => {
    const w = mount(BmCheckbox, { props: { label: 'All', modelValue: true, indeterminate: true, disabled: true } })
    const el = w.find('input').element
    expect(el.checked).toBe(true)
    expect(el.indeterminate).toBe(true)
    expect(el.disabled).toBe(true)
    await w.setProps({ indeterminate: false })
    expect(el.indeterminate).toBe(false)
  })

  it('toggles with Space through the native checkbox', async () => {
    const w = mount(BmCheckbox, { props: { label: 'Flag' }, attachTo: document.body })
    const input = w.find('input')
    input.element.focus()
    input.element.click()
    await w.vm.$nextTick()
    expect(w.emitted('update:modelValue')).toEqual([[true]])
    w.unmount()
  })
})

describe('BmSelect', () => {
  const options = [
    { value: 25, label: '25' },
    { value: 50, label: '50' },
    { value: 100, label: '100', disabled: true }
  ]

  it('shows the selected option and emits the option value with its type', async () => {
    const w = mount(BmSelect, { props: { label: 'Page size', options, modelValue: 50 } })
    const sel = w.find('select')
    expect(sel.element.selectedIndex).toBe(1)
    expect(w.findAll('option')[2].attributes('disabled')).toBeDefined()
    sel.element.selectedIndex = 0
    await sel.trigger('change')
    expect(w.emitted('update:modelValue')).toEqual([[25]])
  })

  it('selects nothing when modelValue matches no option', async () => {
    const w = mount(BmSelect, { props: { label: 'Theme', options: [{ value: 'a', label: 'A' }], modelValue: null } })
    expect(w.find('select').element.selectedIndex).toBe(-1)
    await w.setProps({ modelValue: 'a' })
    await w.vm.$nextTick()
    expect(w.find('select').element.selectedIndex).toBe(0)
  })

  it('has label, hint, error and an optional icon', () => {
    const w = mount(BmSelect, { props: { label: 'Theme', options, hint: 'Applies at once.', error: 'Pick one.', icon: 'theme', id: 'th' } })
    expect(w.find('label').attributes('for')).toBe('th')
    expect(w.find('select').attributes('aria-describedby')).toBe('th-hint th-error')
    expect(w.find('[data-icon="theme"]').exists()).toBe(true)
  })

  it('smallText gives smaller text in the same height', () => {
    expect(mount(BmSelect, { props: { label: 'Folder', options } }).find('.bm-select__box--small-text').exists()).toBe(false)
    const w = mount(BmSelect, { props: { label: 'Folder', options, smallText: true } })
    expect(w.find('.bm-select__box--small-text').exists()).toBe(true)
  })
})

describe('field size and label position', () => {
  const FIELDS = {
    BmInput: { props: { label: 'Subject' }, control: 'input' },
    BmTextarea: { props: { label: 'Note' }, control: 'textarea' },
    BmSelect: { props: { label: 'Priority', options: [{ value: 'a', label: 'A' }] }, control: 'select' },
    BmCombobox: { props: { label: 'From', entries: [{ value: 'a@example.org', label: 'A' }] }, control: 'input' }
  }
  const COMPONENTS = { BmInput, BmTextarea, BmSelect, BmCombobox }

  for (const [name, { props, control }] of Object.entries(FIELDS)) {
    it(`${name}: label beside the control keeps <label for> and the accessible name`, () => {
      const w = mount(COMPONENTS[name], { props: { ...props, labelPosition: 'side', id: 'f' }, attachTo: document.body })
      expect(w.classes()).toContain('bm-field--side')
      const label = w.find('label')
      const el = w.find(control)
      expect(label.attributes('for')).toBe('f')
      expect(el.attributes('id')).toBe('f')
      expect(el.element.labels?.[0]?.textContent ?? label.text()).toBe(props.label)
      // Label first, then the control column.
      expect(w.element.firstElementChild).toBe(label.element)
      expect(w.find('.bm-field__body').element.contains(el.element)).toBe(true)
      w.unmount()
    })

    it(`${name}: size sm marks the field and its control as compact`, () => {
      const w = mount(COMPONENTS[name], { props: { ...props, size: 'sm' } })
      expect(w.classes()).toContain('bm-field--sm')
      expect(w.find('[class*="--sm"]:not(.bm-field)').exists()).toBe(true)
      const d = mount(COMPONENTS[name], { props })
      expect(d.classes()).not.toContain('bm-field--sm')
      expect(d.classes()).not.toContain('bm-field--side')
    })
  }

  it('marks a visible top label, which sits beside the control on a phone', () => {
    expect(mount(BmInput, { props: { label: 'Name' } }).classes()).toContain('bm-field--top')
    expect(mount(BmInput, { props: { label: 'Name', labelPosition: 'side' } }).classes()).not.toContain('bm-field--top')
    expect(mount(BmInput, { props: { label: 'Name', hideLabel: true } }).classes()).not.toContain('bm-field--top')
  })

  it('a hidden label takes no column', () => {
    const w = mount(BmInput, { props: { label: 'Search', hideLabel: true, labelPosition: 'side' } })
    expect(w.classes()).not.toContain('bm-field--side')
  })
})
