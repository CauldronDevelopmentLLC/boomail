// The session summary sent by GET /api/session and POST /api/auth/login.
// displayName is the default address's name. ai: see ai.js.

import { displayName } from '#shared/prefs/identities.js'
import { IDLE_SECONDS } from './sessions.js'
import { aiSummary } from './ai.js'

export function sessionSummary(user, doc) {
  return {
    user,
    displayName: displayName(doc.identities),
    idleTimeout: IDLE_SECONDS,
    prefs: { theme: doc.display.theme, language: doc.display.language, timezone: doc.display.timezone },
    ai: aiSummary(user, doc)
  }
}
