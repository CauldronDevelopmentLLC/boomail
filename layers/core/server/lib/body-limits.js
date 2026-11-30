// JSON body caps for endpoints whose schemas allow more than the 64 KB
// default. Every one of them needs a session, which defineApiRoute checks
// before it reads the body; only auth.login reads a body without one, and
// it keeps the 64 KB default. A route can also pass { maxBody } to
// defineApiRoute, which wins over this table.

const MB = 1024 * 1024

export const BODY_LIMITS = Object.freeze({
  'compose.send': 32 * MB, // body up to 10,000,000 characters (shared/api/compose.js)
  'compose.saveDraft': 32 * MB,
  'filters.put': 8 * MB, // up to 5000 rules
  'filters.safePut': 8 * MB, // up to 2000 entries and 10,000 contacts, 320 characters each
  'prefs.put': 8 * MB, // identities: up to 50 addresses, each with a 20,000-character signature, plus the other sections
  'mail.actions': 1 * MB, // a page of selected uids
  'ai.chat': 4 * MB, // the page context: a draft of up to 200,000 characters and 1000 selected refs
  'ai.putMemory': 1 * MB // 32 KB of text, JSON-escaped
})
