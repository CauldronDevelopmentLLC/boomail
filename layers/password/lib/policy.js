// The new password rules. The panel checks them before it sends, and the
// server checks them again. Each rule has a message key in messages.js.

export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 1024

// Control characters (tabs, line breaks) cannot be typed at a login form.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/

// Returns the first broken rule ('short', 'long', 'blank', 'control', 'same',
// 'address') or null when next is fine.
export function passwordProblem({ user = '', current = '', next = '' } = {}) {
  if (next.length < PASSWORD_MIN) return 'short'
  if (next.length > PASSWORD_MAX) return 'long'
  if (next.trim() === '') return 'blank'
  if (CONTROL.test(next)) return 'control'
  if (current && next === current) return 'same'
  const lower = next.toLowerCase()
  const address = user.toLowerCase()
  const local = address.split('@')[0]
  if (address && (lower === address || (local.length >= 3 && lower === local))) return 'address'
  return null
}
