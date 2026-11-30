// DELETE /api/attachments/:id: remove one upload. 204, or NOT_FOUND.

import { removeUpload } from '#shared/api/compose.js'

export default defineApiRoute(removeUpload, async ({ event, params }) => {
  await useUploads(event).remove(params.id)
  return null
})
