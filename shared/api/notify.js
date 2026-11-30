// The Server-Sent Events stream (layer notify). Event schemas are in shared/events.js.

import { endpoint } from './common.js'

export const events = endpoint({
  id: 'notify.events', method: 'GET', path: '/api/events', layer: 'notify',
  doc: 'Server-Sent Events: folder, new, expunged, session. A ": ping" comment every 25 s.',
  responseType: 'sse'
})
