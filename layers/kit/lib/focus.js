// Focus helpers for BmDialog's focus trap.
const SELECTOR = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])',
  'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]'
].join(',')

export function focusables(root) {
  if (!root) return []
  return [...root.querySelectorAll(SELECTOR)].filter(el => !el.closest('[hidden]') && !el.closest('[inert]'))
}
