import { login } from '#shared/api/auth.js'
import { login as doLogin } from '../../lib/auth.js'

export default defineApiRoute(login, ({ event, body }) => doLogin(event, body))
