// Login and logout (layer core).

import * as s from '../schema.js'
import { endpoint } from './common.js'
import { session } from './session.js'

export const login = endpoint({
  id: 'auth.login', method: 'POST', path: '/api/auth/login', layer: 'core',
  doc: 'IMAP LOGIN with the full address. email is a full address or a bare user name; a bare name gets the domain of the site (Host header, or runtime config loginDomain). The server lowercases it. Creates the session and sets the boomail_sid cookie. Rate-limited: 5 tries per 5 min per IP and per address.',
  body: s.object({
    // A full address, or a bare user name (no spaces or control characters).
    email: s.string({ min: 1, max: 254, pattern: /^[^\s\p{Cc}]+$/u }),
    password: s.string({ min: 1, max: 1024 })
  }),
  response: session
})

export const logout = endpoint({
  id: 'auth.logout', method: 'POST', path: '/api/auth/logout', layer: 'core',
  doc: 'Closes IMAP, removes the session and its uploads. Returns 204. The UI then calls router.replace("/login").',
  responseType: 'none'
})
