// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import { WIDGETS } from '#shared/kit-api.js'
import PasswordChangePanel from '../components/PasswordChangePanel.vue'
import messages from '../lib/messages.js'

// Kit stand-ins with the props from shared/kit-api.js.
const BmInput = {
  props: Object.keys(WIDGETS.BmInput.props),
  emits: ['update:modelValue'],
  template: `<label :class="'in-' + name">{{ label }}
    <input :type="type" :name="name" :autocomplete="autocomplete" :value="modelValue" @input="$emit('update:modelValue', $event.target.value)">
    <span class="hint">{{ hint }}</span><span class="err">{{ error }}</span></label>`
}
const BmButton = {
  props: Object.keys(WIDGETS.BmButton.props),
  template: '<button :type="type" :data-icon="icon" :disabled="busy">{{ label }}</button>'
}

const text = (k, p = {}) => String(messages[k]).replace(/\{(\w+)\}/g, (m, n) => (n in p ? String(p[n]) : m))

function setup(impl) {
  const stubs = createPluginStubs({ reactive, user: 'joe@example.com', api: { 'password.change': impl } })
  stubs.$t.add('password', messages)
  const w = mount(PasswordChangePanel, { global: { mocks: stubs.globals, stubs: { BmInput, BmButton } } })
  return { w, stubs }
}

async function fill(w, current, next, confirm = next) {
  await w.find('.in-current input').setValue(current)
  await w.find('.in-next input').setValue(next)
  await w.find('.in-confirm input').setValue(confirm)
}

describe('PasswordChangePanel', () => {
  let changed
  beforeEach(() => { changed = [] })

  it('renders three password fields and a submit button with an icon', () => {
    const { w } = setup()
    const inputs = w.findAll('input')
    expect(inputs.map(i => i.attributes('type'))).toEqual(['password', 'password', 'password'])
    expect(inputs.map(i => i.attributes('autocomplete'))).toEqual(['current-password', 'new-password', 'new-password'])
    const b = w.find('button')
    expect(b.attributes('type')).toBe('submit')
    expect(b.attributes('data-icon')).toBe('password')
    expect(w.text()).toContain(text('hint', { min: 8 }))
  })

  it('sends the change and clears the form', async () => {
    const { w, stubs } = setup(async body => { changed.push(body) })
    await fill(w, 'old-secret', 'new-secret')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(changed).toEqual([{ current: 'old-secret', next: 'new-secret' }])
    expect(w.find('[role=status]').text()).toBe(text('done'))
    expect(stubs.toasts).toEqual([{ message: text('done'), kind: 'success' }])
    expect(w.findAll('input').map(i => i.element.value)).toEqual(['', '', ''])
  })

  it('checks the fields before it sends', async () => {
    const { w } = setup(async body => { changed.push(body) })
    await fill(w, '', 'short')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(changed).toEqual([])
    expect(w.find('.in-current .err').text()).toBe(text('needCurrent'))
    expect(w.find('.in-next .err').text()).toBe(text('weak.short', { min: 8 }))

    await fill(w, 'old-secret', 'new-secret', 'new-secreT')
    await w.find('form').trigger('submit')
    expect(changed).toEqual([])
    expect(w.find('.in-confirm .err').text()).toBe(text('mismatch'))

    await fill(w, 'old-secret', 'old-secret')
    await w.find('form').trigger('submit')
    expect(w.find('.in-next .err').text()).toBe(text('weak.same'))

    await fill(w, 'old-secret', 'joe@example.com')
    await w.find('form').trigger('submit')
    expect(w.find('.in-next .err').text()).toBe(text('weak.address'))
  })

  it('shows a wrong current password on its field', async () => {
    const { w } = setup(async () => { throw apiError('PASSWORD_WRONG', 'The current password is wrong.', 'current') })
    await fill(w, 'bad-guess', 'new-secret')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('.in-current .err').text()).toBe(text('wrong'))
    expect(w.find('[role=status]').exists()).toBe(false)
    expect(w.find('.in-next input').element.value).toBe('new-secret')
  })

  it('shows the server policy message on the new password', async () => {
    const { w } = setup(async () => { throw apiError('PASSWORD_WEAK', 'Too common.', 'next') })
    await fill(w, 'old-secret', 'password1')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('.in-next .err').text()).toBe('Too common.')
  })

  it('shows rate limits and other failures as a form error', async () => {
    let code = 'RATE_LIMITED'
    let message
    const { w } = setup(async () => { throw apiError(code, message) })
    await fill(w, 'old-secret', 'new-secret')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe(text('limited'))
    code = 'INTERNAL'
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe(text('failed'))
    code = 'MAIL_SERVER'
    message = text('unavailable')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe(text('unavailable'))
  })

  it('shows known server text in the UI language', async () => {
    let err
    const { w, stubs } = setup(async () => { throw err })
    stubs.$t.add('password', { unavailable: 'Nicht eingerichtet.', 'weak.address': 'Nicht die Adresse.' }, 'de')
    stubs.$t.setLocale('de')
    await fill(w, 'old-secret', 'new-secret')
    err = apiError('MAIL_SERVER', text('unavailable'))
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe('Nicht eingerichtet.')
    err = apiError('PASSWORD_WEAK', text('weak.address'), 'next')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('.in-next .err').text()).toBe('Nicht die Adresse.')
  })
})
