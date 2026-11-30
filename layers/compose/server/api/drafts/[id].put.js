// PUT /api/drafts/:id: save the draft to Drafts and delete the older copies.

import { saveDraft } from '#shared/api/compose.js'
import { BoomailError } from '#shared/errors.js'
import { expand } from '#shared/prefs/identities.js'
import {
  MAX_BYTES, specialFolders, findIdentity, loadAttachments, build, addCopy, purgeCopies, requireFrom
} from '../../lib/message.js'

export default defineApiRoute(saveDraft, async ({ event, session, params, body }) => {
  requireFrom(body.from)
  const store = useMailStore(event)
  const folders = await specialFolders(store)
  const identity = findIdentity(expand(usePrefs(event, 'identities').get()), body.from)
  const attachments = loadAttachments(useUploads(event), body.attachments, { skipMissing: true })
  if (attachments.reduce((n, a) => n + a.size, 0) > MAX_BYTES) {
    throw new BoomailError('TOO_LARGE', 'The attachments are over 40 MB. Remove some to save the draft.', { field: 'attachments' })
  }

  const { raw } = await build(body, { identity, attachments, draft: true, draftId: params.id })
  // Append the new copy first, then delete the older ones and the draft
  // this one was reopened from, so a failure never loses the text.
  const saved = await store.appendMessage(folders.drafts, raw, { flags: ['draft', 'seen'] })
  const copy = { folder: folders.drafts, uid: saved.uid }
  addCopy(session, params.id, copy)
  await purgeCopies(store, folders, session, params.id, body.source, copy)
  return { folder: folders.drafts, uid: saved.uid, savedAt: new Date().toISOString() }
})
