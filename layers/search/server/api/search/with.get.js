// GET /api/search/with: all mail with one address or domain, newest first
// (correspondence.js). Mail from the user's login or From addresses is
// marked sent.

import { withWho } from '#shared/api/search.js'
import { expand } from '#shared/prefs/identities.js'
import { correspondence, ownAddresses } from '../../utils/correspondence.js'

export default defineApiRoute(withWho, async ({ event, session, query }) => {
  const ids = expand(await usePrefs(event, 'identities').get())
  const mine = ownAddresses(session.user, ids.map(i => i.email))
  return correspondence.run(useMailStore(event), session.id, query, mine)
})
