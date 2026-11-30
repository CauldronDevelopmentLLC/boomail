// @vitest-environment happy-dom
// Proves the test setup compiles Pug and Stylus in Options API components
// and that the plugin stubs work as global mocks.
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs } from '../shared/plugins.js'
import Sample from './vue/Sample.vue'

describe('component tests', () => {
  it('mount a Pug and Stylus component with the plugin stubs', async () => {
    const stubs = createPluginStubs({ reactive, messages: { 'test.count': 'Count {n}' } })
    const BmButton = { props: ['icon', 'label'], emits: ['click'], template: '<button @click="$emit(\'click\')">{{ label }}</button>' }
    const w = mount(Sample, { global: { mocks: stubs.globals, stubs: { BmButton } } })
    expect(w.find('.count').text()).toBe('Count 0')
    await w.find('button').trigger('click')
    expect(w.find('.count').text()).toBe('Count 1')
  })
})
