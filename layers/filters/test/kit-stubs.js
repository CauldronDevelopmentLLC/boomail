// Stand-ins for the kit widgets, built from shared/kit-api.js, until track K
// lands. Each takes the real props, so a wrong prop name fails the test.
import { h } from 'vue'
import { WIDGETS, ICON_NAMES } from '#shared/kit-api.js'

const propsOf = name => Object.keys(WIDGETS[name].props)
const iconOk = v => !v || ICON_NAMES.includes(v)

function stub(name, render) {
  const w = WIDGETS[name]
  return {
    name,
    inheritAttrs: true,
    props: propsOf(name),
    emits: Object.keys(w.emits),
    created() {
      for (const [k, p] of Object.entries(w.props)) {
        if (p.required && this.$props[k] === undefined) throw new Error(`${name} needs prop ${k}`)
      }
      if ('icon' in this.$props && !iconOk(this.$props.icon)) throw new Error(`${name}: unknown icon ${this.$props.icon}`)
    },
    render() { return render.call(this) }
  }
}

export const kitStubs = {
  BmButton: stub('BmButton', function () {
    return h('button', {
      'data-icon': this.icon, title: this.title, disabled: this.disabled || this.busy,
      onClick: e => this.$emit('click', e)
    }, this.label)
  }),
  BmInput: stub('BmInput', function () {
    return h('label', { class: 'bm-input' }, [
      h('input', {
        'aria-label': this.label, value: this.modelValue, disabled: this.disabled,
        onInput: e => this.$emit('update:modelValue', e.target.value)
      }),
      this.error ? h('span', { class: 'bm-error' }, this.error) : null
    ])
  }),
  BmSelect: stub('BmSelect', function () {
    return h('label', { class: 'bm-select' }, [
      h('select', {
        'aria-label': this.label, value: this.modelValue, disabled: this.disabled,
        onChange: e => this.$emit('update:modelValue', e.target.value)
      }, this.options.map(o => h('option', { value: o.value, selected: o.value === this.modelValue, disabled: !!o.disabled }, o.label))),
      this.error ? h('span', { class: 'bm-error' }, this.error) : null
    ])
  }),
  BmTextarea: stub('BmTextarea', function () {
    return h('textarea', { 'aria-label': this.label, value: this.modelValue, readonly: this.readonly })
  }),
  BmEmptyState: stub('BmEmptyState', function () {
    return h('div', { class: 'bm-empty' }, [h('strong', this.title), h('p', this.text), this.$slots.actions?.()])
  }),
  BmSpinner: stub('BmSpinner', function () { return h('div', { class: 'bm-spinner' }, this.label) }),
  BmTable: stub('BmTable', function () {
    return h('div', { class: ['bm-table', { 'bm-table--lines': this.lines !== false }] }, this.$slots.default?.())
  }),
  BmDialog: stub('BmDialog', function () {
    return this.open ? h('div', { class: 'bm-dialog', role: 'dialog' }, [h('h2', this.title), this.$slots.default?.(), this.$slots.actions?.()]) : null
  })
}
