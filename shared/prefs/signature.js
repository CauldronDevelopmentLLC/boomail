// Prefs section "signature" (layer options).
// enabled: add the signature automatically (user decision: on by default; the
// importer copies SquirrelMail's use_signature).
// sigFirst: put the signature above the quoted text, else at the end.

import * as s from '../schema.js'

export const SECTION = 'signature'
export const OWNER = 'options'

export const schema = s.object({
  enabled: s.optional(s.boolean(), true),
  sigFirst: s.optional(s.boolean(), false)
})
export const defaults = () => ({ enabled: true, sigFirst: false })
