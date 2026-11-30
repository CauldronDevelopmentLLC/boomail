// Prefs section "compose" (layer compose).
// citationStyle follows SquirrelMail's reply_citation_style values.

import * as s from '../schema.js'

export const SECTION = 'compose'
export const OWNER = 'compose'

export const CITATION_STYLES = Object.freeze(['none', 'author_said', 'quote_who', 'date_time_author'])

export const schema = s.object({
  citationStyle: s.optional(s.oneOf(CITATION_STYLES), 'date_time_author'),
  includeSelfReplyAll: s.optional(s.boolean(), false),
  requestMdn: s.optional(s.boolean(), false)
})
export const defaults = () => s.check(schema, {}).value
