// The prefs document (layer core). Checked against shared/prefs/.

import { endpoint } from './common.js'
import { prefs } from '../prefs/index.js'

export const get = endpoint({
  id: 'prefs.get', method: 'GET', path: '/api/prefs', layer: 'core',
  doc: 'The whole prefs document, with defaults filled in.',
  response: prefs
})

export const put = endpoint({
  id: 'prefs.put', method: 'PUT', path: '/api/prefs', layer: 'core',
  doc: 'Replace the prefs document. Missing sections and keys get defaults. Returns the stored document.',
  body: prefs,
  response: prefs
})
