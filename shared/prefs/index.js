// The whole prefs document: /var/lib/boomail/users/<lowercase-address>/prefs.json
// Each feature reads and writes only its own section (see OWNER in each file).
// check(prefs, doc) fills missing sections and keys with defaults.
// Do not store per-request state or other services' passwords in prefs.

import * as s from '../schema.js'
import * as identities from './identities.js'
import * as signature from './signature.js'
import * as display from './display.js'
import * as list from './list.js'
import * as folders from './folders.js'
import * as compose from './compose.js'
import * as notify from './notify.js'
import * as layout from './layout.js'
import * as ai from './ai.js'

export const VERSION = 1

export const SECTIONS = Object.freeze({ identities, signature, display, list, folders, compose, notify, layout, ai })

const shape = { version: s.optional(s.oneOf([VERSION]), VERSION) }
for (const [name, mod] of Object.entries(SECTIONS)) shape[name] = s.optional(mod.schema, mod.defaults)

export const prefs = s.object(shape)

export function defaultPrefs() {
  return s.check(prefs, {}).value
}

// Prefs path rule: one profile per lowercase address, whatever case the user typed.
export function normalizeLogin(address) {
  return String(address).trim().toLowerCase()
}

// Path of a user's directory, relative to /var/lib/boomail/. Throws on an
// address that is not safe to use as a directory name.
export function userDir(address) {
  const a = normalizeLogin(address)
  if (!s.isEmail(a) || a.includes('/') || a.startsWith('.')) throw new Error('Not a valid login address.')
  return `users/${a}`
}
export const prefsPath = address => `${userDir(address)}/prefs.json`
