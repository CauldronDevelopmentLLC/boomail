// Simple stand-ins for the kit widgets named in shared/kit-api.js, so the
// panels can be tested before track K lands. Each keeps the contract's props
// and events and renders plain elements that tests can find and drive.

import { h } from 'vue'
import { WIDGETS } from '#shared/kit-api.js'

const propsOf = name => Object.keys(WIDGETS[name].props)
const emitsOf = name => Object.keys(WIDGETS[name].emits)

const make = (name, render) => ({ name, props: propsOf(name), emits: emitsOf(name), render })

export const kitStubs = {
  BmButton: make('BmButton', function () {
    return h('button', {
      class: 'bm-button', 'data-icon': this.icon, title: this.title, disabled: this.disabled || this.busy,
      onClick: e => this.$emit('click', e)
    }, this.label)
  }),
  BmInput: make('BmInput', function () {
    return h('label', { class: 'bm-input' }, [
      h('span', { class: 'label' }, this.label),
      h('input', {
        type: this.type, value: this.modelValue,
        onInput: e => this.$emit('update:modelValue', e.target.value)
      }),
      this.error ? h('span', { class: 'error' }, this.error) : null
    ])
  }),
  BmTextarea: make('BmTextarea', function () {
    return h('label', { class: 'bm-textarea' }, [
      h('span', { class: 'label' }, this.label),
      h('textarea', { value: this.modelValue, onInput: e => this.$emit('update:modelValue', e.target.value) }),
      this.error ? h('span', { class: 'error' }, this.error) : null
    ])
  }),
  BmCheckbox: make('BmCheckbox', function () {
    return h('label', { class: 'bm-checkbox' }, [
      h('input', {
        type: 'checkbox', checked: this.modelValue, disabled: this.disabled,
        onChange: e => this.$emit('update:modelValue', e.target.checked)
      }),
      h('span', { class: 'label' }, this.label)
    ])
  }),
  BmSelect: make('BmSelect', function () {
    return h('label', { class: 'bm-select' }, [
      h('span', { class: 'label' }, this.label),
      h('select', {
        value: this.modelValue, disabled: this.disabled,
        onChange: e => this.$emit('update:modelValue', e.target.value)
      }, this.options.map(o => h('option', { value: o.value, selected: o.value === this.modelValue }, o.label)))
    ])
  }),
  BmTabs: make('BmTabs', function () {
    return h('div', { class: 'bm-tabs' }, [
      h('div', { role: 'tablist' }, this.tabs.map(t => h('button', {
        role: 'tab', 'data-tab': t.id, 'aria-selected': String(t.id === this.modelValue),
        onClick: () => this.$emit('update:modelValue', t.id)
      }, t.label))),
      h('div', { role: 'tabpanel' }, this.$slots.default?.())
    ])
  }),
  BmEmptyState: make('BmEmptyState', function () {
    return h('div', { class: 'bm-empty-state' }, [h('strong', this.title), this.text, this.$slots.actions?.()])
  }),
  BmDialog: make('BmDialog', function () {
    if (!this.open) return null
    return h('div', { class: 'bm-dialog', role: 'dialog', 'data-title': this.title }, [
      h('h2', this.title),
      h('div', { class: 'bm-dialog__body' }, this.$slots.default?.()),
      h('div', { class: 'bm-dialog__actions' }, this.$slots.actions?.())
    ])
  }),
  BmSpinner: make('BmSpinner', function () {
    return h('span', { class: 'bm-spinner' }, this.label)
  }),
  BmTable: make('BmTable', function () {
    return h('div', { class: ['bm-table', { 'bm-table--lines': this.lines !== false }] }, this.$slots.default?.())
  })
}
