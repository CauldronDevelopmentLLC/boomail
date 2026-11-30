// Client-side deadline for API calls, so the editor never spins forever.
//   await deadline(signal => this.$api.filters.get({ signal }), 20000, () => new Error('...'))
// work gets an AbortSignal that aborts at the deadline. Rejects with
// onTimeout() at the deadline; a late result or error is dropped.

import { parseField } from './rules.js'

export const LOAD_TIMEOUT = 20000
export const FOLDERS_TIMEOUT = 10000
export const SAVE_TIMEOUT = 75000 // longer than the server's 60 s, so the server's answer wins

export function deadline(work, ms, onTimeout) {
  const ctrl = new AbortController()
  let timer
  const run = Promise.resolve().then(() => work(ctrl.signal))
  run.catch(() => {})
  const late = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      ctrl.abort()
      reject(onTimeout())
    }, ms)
  })
  return Promise.race([run, late]).finally(() => clearTimeout(timer))
}

// The text to show for a failed request, in the UI language. t is this.$t
// (with t.error). A fetch that never reached the server has no error code
// (TypeError "Failed to fetch"). The server's own messages are English, so
// API errors map to this layer's text, else to core's by code.
export function failureText(e, t) {
  if (e && e.timeout) return e.message
  if (e && (e.name === 'AbortError' || e.code === 'TIMEOUT')) return t('filters.noAnswer')
  if (!e || !e.code) return t('filters.network')
  const at = parseField(e.field)
  if (e.code === 'SIEVE_ERROR') return at ? t('filters.sieveRefusedRule', { n: at.index + 1 }) : t('filters.sieveRefused')
  if (e.code === 'TOO_LARGE') return t('filters.tooLarge')
  if (e.code === 'BAD_REQUEST' && at) return t('filters.badRule', { n: at.index + 1 })
  return t.error ? t.error(e) : e.message || t('filters.network')
}

// The text under a rule for a save error at that rule.
const PART_ERRORS = { header: 'filters.needHeader', value: 'filters.badValue', folder: 'filters.badFolder' }

export function ruleErrorText(e, t) {
  const at = parseField(e?.field)
  if (e?.code === 'SIEVE_ERROR') return t('filters.sieveRule')
  if (e?.code === 'BAD_REQUEST' && PART_ERRORS[at?.part]) return t(PART_ERRORS[at.part])
  return failureText(e, t)
}
