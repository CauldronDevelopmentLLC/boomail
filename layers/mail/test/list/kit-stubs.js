// Kit widget stubs built from shared/kit-api.js, for component tests until
// track K's widgets exist. Each stub takes the widget's real props and emits,
// renders a plain element with data-widget, and renders its slots.

import { h } from 'vue'
import { WIDGETS, kebab } from '#shared/kit-api.js'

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

function stub(name, def) {
  return {
    name,
    props: propDefs(def.props),
    emits: Object.keys(def.emits),
    data() {
      return name === 'BmVirtualList' ? { cursor: 0, anchor: 0 } : {}
    },
    methods: name === 'BmVirtualList' ? { ensureVisible() {}, scrollToKey() {} } : {},
    render() {
      const attrs = { 'data-widget': kebab(name) }
      const p = this.$props
      for (const k of ['icon', 'label', 'title', 'name']) if (p[k]) attrs[`data-${k}`] = p[k]
      if (p.disabled) attrs['data-disabled'] = ''
      if (name === 'BmVirtualList') {
        const rows = this.items.map((item, index) => this.$slots.default?.({
          item, index, selected: this.selected.includes(item[this.itemKey]), active: this.active === item[this.itemKey]
        }))
        return h('div', { ...attrs, tabindex: 0 }, this.items.length ? rows : this.$slots.empty?.())
      }
      if (name === 'BmBadge') return h('span', attrs, String(this.count))
      if (name === 'BmMenuButton') {
        return h('div', attrs, this.items.map(i => h('span', { 'data-item': i.id, 'data-level': i.level, 'data-item-disabled': i.disabled ? '' : undefined }, i.label)))
      }
      if (name === 'BmEmptyState') return h('div', attrs, [this.title, this.$slots.actions?.()])
      return h('div', attrs, [this.$props.label || '', this.$slots.default?.()])
    }
  }
}

export const kitStubs = Object.fromEntries(Object.entries(WIDGETS).map(([n, d]) => [n, stub(n, d)]))

export const RouterLink = {
  name: 'RouterLink',
  props: { to: { type: [String, Object], required: true } },
  render() {
    return h('a', { href: this.to }, this.$slots.default?.())
  }
}
