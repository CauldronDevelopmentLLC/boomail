// GET /api/compose/init: the prefilled compose for one mode (plan #spec-compose).
// Reply modes pick From by the reply rules. New, reply, reply-all and forward
// get the signature. Forward, draft and edit-as-new add the original
// attachments as uploads; forward-attachment adds the whole original as a .eml upload.

import { randomUUID } from 'node:crypto'
import { init } from '#shared/api/compose.js'
import { BoomailError } from '#shared/errors.js'
import { expand } from '#shared/prefs/identities.js'
import { composeReadMessage } from './-read.js'
import { fallbackIdentities } from '#layers/compose/utils/reply-from.js'
import { buildComposeMessage } from '#layers/compose/utils/reply-from-quote.js'

// Postfix message_size_limit (plan #spec-compose).
const MAX_BYTES = 40960000

const NEEDS_ORIGINAL = new Set(['reply', 'reply-all', 'forward', 'forward-attachment', 'draft', 'edit-as-new'])

function emlName(subject) {
  const clean = [...String(subject || '')].map(c => (c.charCodeAt(0) < 32 ? ' ' : c)).join('')
  const base = clean.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
  return `${base || 'message'}.eml`
}

export default defineApiRoute(init, async ({ event, session, query }) => {
  const { mode } = query
  let original = null
  let raw = null
  if (NEEDS_ORIGINAL.has(mode)) {
    if (!query.folder) throw new BoomailError('BAD_REQUEST', 'Pick a message first.', { field: 'folder' })
    if (!query.uid) throw new BoomailError('BAD_REQUEST', 'Pick a message first.', { field: 'uid' })
    const fetched = await useMailStore(event).fetchMessage(query.folder, query.uid)
    raw = fetched.raw
    original = await composeReadMessage(raw)
    if (!original.date && fetched.internalDate) {
      const d = new Date(fetched.internalDate)
      if (!Number.isNaN(d.getTime())) original.date = d
    }
  }

  const display = await usePrefs(event, 'display').get()
  const identities = fallbackIdentities(expand(await usePrefs(event, 'identities').get()), session.user)
  const built = buildComposeMessage({
    mode,
    original,
    identities,
    signaturePrefs: (await usePrefs(event, 'signature').get()),
    composePrefs: (await usePrefs(event, 'compose').get()),
    user: session.user,
    timeZone: display.timezone,
    lang: display.language,
    to: query.to || '',
    subject: query.subject || '',
    body: query.body || '',
    source: original ? { folder: query.folder, uid: query.uid } : null
  })

  const attachments = []
  if (mode === 'forward' || mode === 'draft' || mode === 'edit-as-new') {
    const uploads = useUploads(event)
    for (const a of original.attachments) {
      attachments.push(await uploads.add({ name: a.name, type: a.type || 'application/octet-stream', data: a.data }))
    }
  } else if (mode === 'forward-attachment') {
    attachments.push(await useUploads(event).add({ name: emlName(original.subject), type: 'message/rfc822', data: raw }))
  }
  built.message.attachments = attachments.map(a => a.id)

  return {
    draftId: randomUUID(),
    identities,
    identity: built.identity,
    message: built.message,
    attachments,
    signature: built.signature,
    maxBytes: MAX_BYTES
  }
})
