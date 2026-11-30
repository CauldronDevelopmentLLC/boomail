// kitText(vm, key, params): a kit widget's own text in the UI language.
// Uses this.$t when core has added the kit messages, else the English file.
import en from '../messages.js'

const fill = (text, params) => String(text).replace(/\{(\w+)\}/g, (m, k) => (params && k in params ? String(params[k]) : m))

export function kitText(vm, key, params) {
  const t = vm?.$t
  if (typeof t === 'function' && typeof t.has === 'function' && t.has(`kit.${key}`)) return t(`kit.${key}`, params)
  return fill(en[key] ?? key, params)
}
