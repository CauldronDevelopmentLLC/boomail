// PUT /api/filters: generate the script, then CHECKSCRIPT, PUTSCRIPT and SETACTIVE.
// replace: true overwrites a script edited elsewhere. Answers MAIL_SERVER
// within TIMEOUTS.save when ManageSieve does not answer.
import { put } from '#shared/api/filters.js'
import { saveFilters, withTimeout, TIMEOUTS } from '../../lib/service.js'

export default defineApiRoute(put, async ({ event, body }) =>
  withTimeout(() => saveFilters(useSieve(event), body.rules, { replace: body.replace }), TIMEOUTS.save))
