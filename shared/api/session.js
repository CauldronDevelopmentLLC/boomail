// The current session (layer core).

import * as s from '../schema.js'
import { endpoint } from './common.js'
import { themeId } from '../prefs/display.js'

export const session = s.object({
  user: s.email(), // the lowercase login address
  displayName: s.string({ max: 200 }), // the default identity's name, or ""
  idleTimeout: s.number({ int: true, min: 1 }), // seconds; 8 h
  prefs: s.object({
    theme: themeId,
    language: s.string({ max: 16 }),
    timezone: s.string({ max: 64 })
  }),
  // AI assistant (phase 4). site: ai.json turns AI on, so Options › AI shows.
  // enabled: also on in the user's prefs and a key is saved, so the pane
  // shows. Missing (a core before 4.C) means AI_OFF.
  ai: s.optional(s.object({ site: s.boolean(), enabled: s.boolean() }))
})

export const AI_OFF = Object.freeze({ site: false, enabled: false })

export const get = endpoint({
  id: 'session.get', method: 'GET', path: '/api/session', layer: 'core',
  doc: 'User, display name and a prefs summary. 401 AUTH_REQUIRED when there is no session.',
  response: session
})
