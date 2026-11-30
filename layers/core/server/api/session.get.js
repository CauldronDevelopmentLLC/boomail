import { get } from '#shared/api/session.js'
import { getCore } from '../lib/core.js'
import { sessionSummary } from '../lib/summary.js'

export default defineApiRoute(get, ({ session }) => sessionSummary(session.user, getCore().prefs.read(session.user)))
