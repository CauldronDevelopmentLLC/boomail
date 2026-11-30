import { logout } from '#shared/api/auth.js'
import { logout as doLogout } from '../../lib/auth.js'

export default defineApiRoute(logout, ({ event }) => doLogout(event))
