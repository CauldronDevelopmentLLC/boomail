import { put } from '#shared/api/prefs.js'
import { getCore } from '../lib/core.js'

export default defineApiRoute(put, ({ session, body }) => getCore().prefs.write(session.user, body))
