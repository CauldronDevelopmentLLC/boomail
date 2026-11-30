// Kit widget stubs built from WIDGETS_ALL in shared/kit-api.js (so BmMarkdown
// and BmProgress tone are there before track K lands them). Each stub takes
// the widget's real props and emits and renders a plain element with
// data-widget. BmMarkdown renders [[ref]] through its citation slot, like the
// contract says; BmTextarea renders a real textarea so key events bubble.

import { h } from 'vue'
import { WIDGETS_ALL, kebab } from '#shared/kit-api.js'

const TYPES = { String, Number, Boolean, Array, Object, Function }

function propDefs(props) {
  const out = {}
  for (const [k, p] of Object.entries(props)) {
    const type = Array.isArray(p.type) ? p.type.map(t => TYPES[t]) : TYPES[p.type]
    out[k] = { type, required: !!p.required }
    if ('default' in p) out[k].default = typeof p.default === 'object' && p.default !== null ? () => structuredClone(p.default) : p.default
  }
  return out
}

const CITE = /\[\[([^\]\n]+)\]\]/g

function markdown(vm) {
  const parts = []
  let at = 0
  for (const m of vm.source.matchAll(CITE)) {
    if (m.index > at) parts.push(vm.source.slice(at, m.index))
    parts.push(vm.$slots.citation ? vm.$slots.citation({ ref: m[1] }) : m[0])
    at = m.index + m[0].length
  }
  if (at < vm.source.length) parts.push(vm.source.slice(at))
  return h('div', { 'data-widget': 'bm-markdown' }, parts.flat())
}

function stub(name, def) {
  return {
    name,
    props: propDefs(def.props),
    emits: Object.keys(def.emits),
    render() {
      const p = this.$props
      const attrs = { 'data-widget': kebab(name) }
      for (const k of ['icon', 'label', 'title', 'name', 'tone', 'text']) if (p[k] !== undefined && p[k] !== null && p[k] !== '') attrs[`data-${k}`] = p[k]
      if (p.disabled) attrs['data-disabled'] = ''
      if (p.busy) attrs['data-busy'] = ''
      if (name === 'BmMarkdown') return markdown(this)
      if (name === 'BmProgress') return h('div', { ...attrs, 'data-value': p.value === null ? 'null' : String(p.value) })
      if (name === 'BmTextarea') {
        return h('textarea', {
          ...attrs,
          value: p.modelValue,
          placeholder: p.placeholder,
          onInput: e => this.$emit('update:modelValue', e.target.value)
        })
      }
      if (name === 'BmSelect') return h('div', { ...attrs, 'data-value': p.modelValue }, p.options.map(o => h('span', { 'data-option': o.value }, o.label)))
      if (name === 'BmCheckbox') return h('div', { ...attrs, 'data-checked': p.modelValue ? 'true' : 'false' }, p.label)
      if (name === 'BmButton') return h('div', attrs, p.label || '')
      return h('div', attrs, [p.label || '', this.$slots.default?.()])
    }
  }
}

export const kitStubs = Object.fromEntries(Object.entries(WIDGETS_ALL).map(([n, d]) => [n, stub(n, d)]))

export const RouterLink = {
  name: 'RouterLink',
  props: { to: { type: [String, Object], required: true } },
  render() {
    return h('a', { href: this.to, 'data-to': this.to }, this.$slots.default?.())
  }
}

export const stubs = { ...kitStubs, RouterLink }
