// POST /api/attachments: store many uploaded files (field "files") for this
// session. Returns one entry per file, in order.

import { upload } from '#shared/api/compose.js'
import { getRequestHeader } from 'h3'
import { BoomailError } from '#shared/errors.js'
import { MAX_BYTES, base64Size } from '../../../stores/drafts-size.js'
import { readCappedBody, parseFiles, checkSessionRoom } from '../../lib/upload-limits.js'

// The body is read here, with a size cap, not by defineApiRoute (bodyType
// multipart), so a huge request never sits in memory or on disk.
export default defineApiRoute(upload, async ({ event }) => {
  const uploads = useUploads(event)
  checkSessionRoom(uploads.list()) // full already: refuse before reading
  const body = await readCappedBody(event)
  const files = await parseFiles(body, getRequestHeader(event, 'content-type'))
  if (!files.length) throw new BoomailError('BAD_REQUEST', 'Choose at least one file.', { field: 'files' })
  for (const f of files) {
    if (base64Size(f.data.length) > MAX_BYTES) {
      throw new BoomailError('TOO_LARGE', `${cleanName(f.name)} is over 40 MB after encoding.`, { field: 'files' })
    }
  }
  checkSessionRoom(uploads.list(), files.map(f => f.data.length))
  const attachments = []
  for (const f of files) {
    const added = await uploads.add({
      name: cleanName(f.name),
      type: (f.type || 'application/octet-stream').slice(0, 200),
      data: f.data
    })
    attachments.push({ id: added.id, name: added.name, size: added.size, type: added.type })
  }
  return { attachments }
})

// A file name without a path, control characters or more than 255 characters.
function cleanName(name) {
  // eslint-disable-next-line no-control-regex
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, '').trim()
  return (base || 'attachment').slice(0, 255)
}
