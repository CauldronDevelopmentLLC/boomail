// Prefs section "ai" (layer ai, phase 4). The assistant is off until the
// user turns it on in Options › AI and saves a key. model '' means the site
// default (shared/ai-site.js); a model the site no longer lists falls back
// to it too. The key is never in prefs (useAiStore).

import * as s from '../schema.js'
import { EFFORTS } from '../ai-site.js'

export const SECTION = 'ai'
export const OWNER = 'ai'

export const schema = s.object({
  enabled: s.optional(s.boolean(), false),
  model: s.optional(s.string({ max: 200 }), ''),
  effort: s.optional(s.oneOf(EFFORTS), 'medium'),
  autoCompact: s.optional(s.boolean(), true)
})
export const defaults = () => ({ enabled: false, model: '', effort: 'medium', autoCompact: true })
