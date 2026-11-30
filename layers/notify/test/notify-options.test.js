// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { WIDGETS } from '#shared/kit-api.js'
import messages from '../messages.js'
import NotifyOptions from '../components/NotifyOptions.vue'
import { installNotify, notifyStore } from '../stores/notify.js'

// Kit widget stubs that keep the props from shared/kit-api.js.
const BmCheckbox = {
  props: Object.keys(WIDGETS.BmCheckbox.props),
  emits: ['update:modelValue'],
  template: '<label class="bm-checkbox" :data-checked="String(modelValue)" :data-disabled="String(disabled)">{{ label }}<span class="hint">{{ hint }}</span><i @click="$emit(\'update:modelValue\', !modelValue)" class="toggle"></i></label>'
}
const BmButton = {
  props: Object.keys(WIDGETS.BmButton.props),
  emits: ['click'],
  template: '<a class="bm-button" :data-icon="icon" @click="$emit(\'click\')">{{ label }}</a>'
}

let permission = 'default'
const Notification = { get permission() { return permission }, requestPermission: async () => { permission = 'granted'; return permission } }

function mountPanel({ prefs, fail } = {}) {
  const stubs = createPluginStubs({ reactive, prefs })
  stubs.$t.add('notify', messages)
  if (fail) stubs.$prefs.set = async () => { throw new Error('nope') }
  installNotify({ $events: stubs.$events, $prefs: stubs.$prefs, $t: stubs.$t, win: { document: { title: 'boomail' }, Notification } })
  const w = mount(NotifyOptions, { global: { mocks: stubs.globals, stubs: { BmCheckbox, BmButton } } })
  return { w, stubs }
}

describe('NotifyOptions', () => {
  beforeEach(() => { permission = 'default' })

  it('is on by default and offers to ask the browser', () => {
    const { w } = mountPanel()
    expect(w.find('.bm-checkbox').attributes('data-checked')).toBe('true')
    expect(w.find('.status').text()).toBe(messages.default)
    expect(w.find('.bm-button').attributes('data-icon')).toBe('notifications')
  })

  it('asks the browser on Allow', async () => {
    const { w } = mountPanel()
    await w.find('.bm-button').trigger('click')
    await flushPromises()
    expect(notifyStore.permission).toBe('granted')
    expect(w.find('.status').text()).toBe(messages.granted)
    expect(w.find('.bm-button').exists()).toBe(false)
  })

  it('saves the pref and asks when turned on', async () => {
    const { w, stubs } = mountPanel({ prefs: { notify: { browser: false } } })
    expect(w.find('.bm-checkbox').attributes('data-checked')).toBe('false')
    await w.find('.toggle').trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('notify')).toEqual({ browser: true })
    expect(permission).toBe('granted')
  })

  it('saves the pref when turned off', async () => {
    const { w, stubs } = mountPanel()
    await w.find('.toggle').trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('notify')).toEqual({ browser: false })
    expect(w.find('.bm-checkbox').attributes('data-checked')).toBe('false')
  })

  it('says when the browser blocks notifications', () => {
    permission = 'denied'
    const { w } = mountPanel()
    expect(w.find('.status').text()).toBe(messages.denied)
    expect(w.find('.bm-button').exists()).toBe(false)
  })

  it('shows an error toast when saving fails', async () => {
    const { w, stubs } = mountPanel({ fail: true })
    await w.find('.toggle').trigger('click')
    await flushPromises()
    expect(stubs.toasts).toEqual([{ message: messages.saveFailed, kind: 'error' }])
  })
})
