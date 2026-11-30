// GET /api/message: headers, HTML as sent, text, parts, list headers and the
// read receipt request. The browser cleans the HTML (utils/clean-html.js).
// Does not set \Seen; the reader marks the message read with mail.actions.

import { get } from '#shared/api/mail.js'
import { buildMessage } from './message/-message.js'

export default defineApiRoute(get, async ({ event, query }) => {
  const fetched = await useMailStore(event).fetchMessage(query.folder, query.uid)
  return buildMessage({ folder: query.folder, fetched })
})
