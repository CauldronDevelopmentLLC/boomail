// POST /api/password: change the login password (shared/api/password.js).


import { change } from '#shared/api/password.js'
import { usePasswordService } from '../lib/password.js'

export default defineApiRoute(change, async ({ event, session, body }) => {
  await usePasswordService(event).change({ user: session.user, current: body.current, next: body.next })
  // The session keeps working with the new password.
  await updateSessionPassword(event, body.next)
})
