// GET /api/filters: the rules, or the script read-only when it was edited elsewhere.
// Answers MAIL_SERVER within TIMEOUTS.load when ManageSieve does not answer.
import { get } from '#shared/api/filters.js'
import { loadFilters, withTimeout, TIMEOUTS } from '../../lib/service.js'

export default defineApiRoute(get, async ({ event }) => withTimeout(() => loadFilters(useSieve(event)), TIMEOUTS.load))
