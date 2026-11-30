// DELETE /api/drafts/:id: discard. Deletes the saved draft for good (expunge,
// not Trash; user decision) and the draft the user opened from Drafts. 204.

import { discardDraft } from '#shared/api/compose.js'
import { specialFolders, discardDraft as discard } from '../../lib/message.js'

export default defineApiRoute(discardDraft, async ({ event, session, params, query }) => {
  const store = useMailStore(event)
  const folders = await specialFolders(store)
  const source = query.folder && query.uid ? { folder: query.folder, uid: query.uid } : null
  await discard(store, folders, session, params.id, source)
  return null
})
