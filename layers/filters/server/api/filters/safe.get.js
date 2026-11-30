// GET /api/filters/safe: the safe senders (lib/safe.js).

import { safeGet } from '#shared/api/filters.js'
import { loadSafe } from '../../../lib/safe.js'
import { withTimeout, TIMEOUTS } from '../../../lib/service.js'

export default defineApiRoute(safeGet, ({ event }) => withTimeout(async () => {
  const doc = await loadSafe(useSieve(event))
  return { entries: doc.entries, contacts: doc.contacts }
}, TIMEOUTS.load))
