// Change password (layer password). The server checks the current password
// with an IMAP login, then asks the boomail-passwd socket service to change it.

import * as s from '../schema.js'
import { endpoint } from './common.js'

export const change = endpoint({
  id: 'password.change', method: 'POST', path: '/api/password', layer: 'password',
  doc: 'Change the login password. PASSWORD_WRONG (field "current") or PASSWORD_WEAK (field "next"). Returns 204.',
  body: s.object({
    current: s.string({ min: 1, max: 1024 }),
    next: s.string({ min: 8, max: 1024 })
  }),
  responseType: 'none'
})
