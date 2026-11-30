// Stand-ins for the kit widgets, built from shared/kit-api.js, so component
// tests run before track K lands. Each stub takes the widget's props and
// emits, and renders its slots. A few render a native control so tests can
// type and click.

import { h } from 'vue'
import { WIDGETS, kebab } from '#shared/kit-api.js'

function propsOf(name) {
  return Object.keys(WIDGETS[name].props)
}

function generic(name) {
  return {
    name,
    props: propsOf(name),
    emits: Object.keys(WIDGETS[name].emits),
    render() {
      const attrs = { 'data-widget': kebab(name) }
      for (const p of propsOf(name)) {
        const v = this[p]
        if (v !== undefined && v !== null && typeof v !== 'object') attrs[`data-${kebab(p)}`] = String(v)
      }
      return h('div', attrs, Object.values(this.$slots).map(s => s()))
    }
  }
}

const special = {
  BmButton: {
    name: 'BmButton',
    props: propsOf('BmButton'),
    emits: ['click'],
    render() {
      return h('button', {
        'data-widget': 'bm-button', 'data-icon': this.icon, type: this.type, disabled: this.disabled || this.busy,
        title: this.title, onClick: e => this.$emit('click', e)
      }, this.label)
    }
  },
  BmInput: {
    name: 'BmInput',
    props: propsOf('BmInput'),
    emits: ['update:modelValue', 'enter', 'blur'],
    methods: { focus() { this.$el.querySelector('input').focus() }, select() {} },
    render() {
      return h('label', { 'data-widget': 'bm-input' }, [this.label, h('input', {
        name: this.name, value: this.modelValue,
        onInput: e => this.$emit('update:modelValue', e.target.value),
        onKeydown: e => { if (e.key === 'Enter') this.$emit('enter', e) }
      })])
    }
  },
  BmSelect: {
    name: 'BmSelect',
    props: propsOf('BmSelect'),
    emits: ['update:modelValue'],
    render() {
      return h('label', { 'data-widget': 'bm-select' }, [this.label, h('select', {
        name: this.name, value: this.modelValue,
        onChange: e => this.$emit('update:modelValue', e.target.value)
      }, this.options.map(o => h('option', { value: o.value, disabled: o.disabled, selected: o.value === this.modelValue }, o.label)))])
    }
  },
  BmVirtualList: {
    name: 'BmVirtualList',
    props: propsOf('BmVirtualList'),
    emits: ['update:selected', 'open', 'reachEnd'],
    render() {
      if (!this.items.length) return h('div', { 'data-widget': 'bm-virtual-list' }, this.$slots.empty?.())
      return h('div', { 'data-widget': 'bm-virtual-list', 'aria-label': this.label }, this.items.map((item, index) => {
        const key = item[this.itemKey]
        return h('div', { class: 'vl-row', 'data-key': key, onClick: () => this.$emit('open', key) },
          this.$slots.default?.({ item, index, selected: this.selected.includes(key), active: this.active === key }))
      }))
    }
  }
}

export const kitStubs = Object.fromEntries(Object.keys(WIDGETS).map(n => [n, special[n] || generic(n)]))
