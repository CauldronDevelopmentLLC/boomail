// GET /api/message/source: the raw RFC 822 source as text/plain.

import { source } from '#shared/api/mail.js'

export default defineApiRoute(source, async ({ event, query }) => {
  const raw = await useMailStore(event).fetchSource(query.folder, query.uid)
  setResponseHeaders(event, {
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, no-store'
  })
  return new TextDecoder('utf-8').decode(raw)
})
