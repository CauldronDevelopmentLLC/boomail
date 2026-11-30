// PUT /api/filters/safe: save the safe senders (lib/safe.js).

import { safePut } from '#shared/api/filters.js'
import { saveSafe } from '../../../lib/safe.js'
import { withTimeout, TIMEOUTS } from '../../../lib/service.js'

export default defineApiRoute(safePut, ({ event, session, body }) =>
  withTimeout(() => saveSafe(useSieve(event), session.user, body), TIMEOUTS.save))
