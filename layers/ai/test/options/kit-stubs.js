// Stand-ins for the kit widgets in the Options › AI component tests, built
// from shared/kit-api.js: each takes the real props, so a wrong prop name or
// icon fails the test.
import { h } from 'vue'
import { WIDGETS_ALL, ICON_NAMES_ALL } from '#shared/kit-api.js'

function stub(name, render) {
  const w = WIDGETS_ALL[name]
  return {
    name,
    inheritAttrs: true,
    props: Object.keys(w.props),
    emits: Object.keys(w.emits),
    created() {
      for (const [k, p] of Object.entries(w.props)) {
        if (p.required && this.$props[k] === undefined) throw new Error(`${name} needs prop ${k}`)
      }
      if ('icon' in this.$props && this.$props.icon && !ICON_NAMES_ALL.includes(this.$props.icon)) throw new Error(`${name}: unknown icon ${this.$props.icon}`)
      if (name === 'BmButton' && !this.label && !this.title) throw new Error('An icon-only BmButton needs a title.')
    },
    render() { return render.call(this) }
  }
}

const err = vm => (vm.error ? h('span', { class: 'bm-error' }, vm.error) : null)
const hint = vm => (vm.hint ? h('span', { class: 'bm-hint' }, vm.hint) : null)

export const kitStubs = {
  BmButton: stub('BmButton', function () {
    return h('button', {
      'data-icon': this.icon, title: this.title || this.label, disabled: this.disabled || this.busy,
      onClick: e => this.$emit('click', e)
    }, this.label)
  }),
  BmInput: stub('BmInput', function () {
    return h('label', { class: 'bm-input' }, [
      h('input', {
        'aria-label': this.label, type: this.type, value: this.modelValue, disabled: this.disabled,
        onInput: e => this.$emit('update:modelValue', e.target.value),
        onKeydown: e => { if (e.key === 'Enter') this.$emit('enter', e) }
      }),
      hint(this), err(this)
    ])
  }),
  BmTextarea: stub('BmTextarea', function () {
    return h('label', { class: 'bm-textarea' }, [
      h('textarea', {
        'aria-label': this.label, value: this.modelValue, readonly: this.readonly,
        onInput: e => this.$emit('update:modelValue', e.target.value)
      }),
      hint(this), err(this)
    ])
  }),
  BmCheckbox: stub('BmCheckbox', function () {
    return h('label', { class: 'bm-checkbox' }, [
      h('input', { type: 'checkbox', checked: this.modelValue, onChange: e => this.$emit('update:modelValue', e.target.checked) }),
      this.label, hint(this)
    ])
  }),
  BmSelect: stub('BmSelect', function () {
    return h('label', { class: 'bm-select' }, [
      h('select', {
        'aria-label': this.label, value: this.modelValue, disabled: this.disabled,
        onChange: e => this.$emit('update:modelValue', e.target.value)
      }, this.options.map(o => h('option', { value: o.value, selected: o.value === this.modelValue, disabled: !!o.disabled }, o.label))),
      hint(this), err(this)
    ])
  }),
  BmEmptyState: stub('BmEmptyState', function () {
    return h('div', { class: 'bm-empty' }, [h('strong', this.title), h('p', this.text), this.$slots.actions?.()])
  }),
  BmSpinner: stub('BmSpinner', function () { return h('div', { class: 'bm-spinner' }, this.label) }),
  BmTable: stub('BmTable', function () { return h('div', { class: 'bm-table' }, this.$slots.default?.()) }),
  BmDialog: stub('BmDialog', function () {
    return this.open ? h('div', { class: 'bm-dialog', role: 'dialog' }, [h('h2', this.title), this.$slots.default?.(), this.$slots.actions?.()]) : null
  })
}
