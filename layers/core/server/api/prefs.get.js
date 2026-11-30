import { get } from '#shared/api/prefs.js'
import { getCore } from '../lib/core.js'

export default defineApiRoute(get, ({ session }) => getCore().prefs.read(session.user))
