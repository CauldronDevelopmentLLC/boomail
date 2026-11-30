// Stand-ins for the kit widgets, built from shared/kit-api.js, so core's
// component tests run before track K lands. Each stub takes the widget's
// props, emits its events and renders its slots. Props show up as
// data-* attributes for easy checks.

import { h, defineComponent } from 'vue'
import { WIDGETS, kebab } from '#shared/kit-api.js'

export function kitStubs() {
  const out = {}
  for (const [name, w] of Object.entries(WIDGETS)) {
    out[name] = defineComponent({
      name,
      props: Object.keys(w.props),
      emits: Object.keys(w.emits),
      setup(props, { slots, emit, expose }) {
        expose({ focus() {}, select() {}, scrollToKey() {} })
        return () => {
          const attrs = { class: kebab(name) }
          for (const k of Object.keys(w.props)) {
            const v = props[k]
            if (v !== undefined && v !== null && typeof v !== 'object' && typeof v !== 'function') attrs[`data-${kebab(k)}`] = String(v)
          }
          if (name === 'BmButton') {
            return h('span', { ...attrs, role: 'button', onClick: e => emit('click', e) }, props.label)
          }
          if (name === 'BmInput') {
            return h('label', attrs, [props.label, h('span', { class: 'value' }, String(props.modelValue ?? '')), props.error ? h('em', props.error) : null])
          }
          return h('div', attrs, Object.entries(slots).map(([slot, fn]) => h('div', { class: `slot-${slot}` }, fn({}))))
        }
      }
    })
  }
  return out
}
