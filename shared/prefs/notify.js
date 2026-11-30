// Prefs section "notify" (layer notify). No sound (user decision).

import * as s from '../schema.js'

export const SECTION = 'notify'
export const OWNER = 'notify'

export const schema = s.object({
  browser: s.optional(s.boolean(), true)
})
export const defaults = () => ({ browser: true })
