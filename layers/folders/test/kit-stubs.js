// Stand-ins for the kit widgets in component tests, built from the kit
// contract in shared/kit-api.js. Each renders a plain element with its props
// as data attributes, so tests can find and click widgets by name.
//   mount(Page, { global: { mocks: stubs.globals, stubs: kitStubs() } })
import { h } from 'vue'
import { WIDGETS, kebab } from '#shared/kit-api.js'

const TAGS = { BmButton: 'button', BmMenuButton: 'button', BmInput: 'input', BmSelect: 'select', BmCheckbox: 'input' }

function stub(name, def) {
  return {
    name,
    props: Object.keys(def.props),
    emits: Object.keys(def.emits),
    methods: { focus() {}, select() {} },
    render() {
      const attrs = { class: kebab(name), 'data-widget': name }
      for (const [k, v] of Object.entries(this.$props)) {
        if (v === undefined || v === null || v === false || typeof v === 'object') continue
        attrs[`data-${kebab(k)}`] = String(v)
      }
      if (name === 'BmButton' || name === 'BmMenuButton') {
        attrs.disabled = this.disabled || this.busy || undefined
        attrs.onClick = e => this.$emit('click', e)
        return h('button', attrs, this.label || this.title)
      }
      if (name === 'BmInput') {
        attrs.value = this.modelValue
        attrs.onInput = e => this.$emit('update:modelValue', e.target.value)
        attrs.onKeydown = e => { if (e.key === 'Enter') this.$emit('enter', e) }
        return h('input', attrs)
      }
      if (name === 'BmSelect') {
        attrs.onChange = e => this.$emit('update:modelValue', e.target.value)
        return h('select', attrs, this.options.map(o => h('option', { value: o.value, selected: o.value === this.modelValue }, o.label)))
      }
      if (name === 'BmDialog' && !this.open) return null
      const slots = Object.keys(def.slots).map(s => this.$slots[s]?.()).filter(Boolean)
      return h(TAGS[name] || 'div', attrs, slots.flat())
    }
  }
}

export function kitStubs() {
  return Object.fromEntries(Object.entries(WIDGETS).map(([name, def]) => [name, stub(name, def)]))
}
