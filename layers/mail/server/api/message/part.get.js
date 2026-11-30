// GET /api/message/part: the bytes of one attachment or inline image.
// Only plain images, PDF and plain text keep their type; everything else is
// a download, so a message can never put HTML or script on our origin.

import { partBytes } from '#shared/api/mail.js'
import { BoomailError } from '#shared/errors.js'
import { parseHeaders, header, parseParams, decodeTransfer, decodeHeader, safeType, disposition } from './-mime.js'

const SECTION = /^\d{1,4}(\.\d{1,4}){0,20}$/

export default defineApiRoute(partBytes, async ({ event, query }) => {
  if (!SECTION.test(query.part)) throw new BoomailError('BAD_REQUEST', 'Bad part id.', { field: 'part' })
  const { headers: h, body } = await useMailStore(event).fetchPart(query.folder, query.uid, query.part)
  const headers = parseHeaders(Buffer.from(h).toString('latin1'))
  const ct = parseParams(header(headers, 'content-type') || 'text/plain')
  const cd = parseParams(header(headers, 'content-disposition') || '')
  const name = decodeHeader(cd.params.filename || ct.params.name || '') || `part-${query.part}`
  let data = decodeTransfer(body, header(headers, 'content-transfer-encoding'))
  let type = safeType(ct.value)
  if (type && type.startsWith('text/plain')) {
    let text
    try {
      text = new TextDecoder(ct.params.charset || 'utf-8').decode(data)
    } catch {
      text = new TextDecoder('windows-1252').decode(data)
    }
    data = new TextEncoder().encode(text)
  }
  const download = query.download || !type
  setResponseHeaders(event, {
    'content-type': type || 'application/octet-stream',
    'content-disposition': disposition(download ? 'attachment' : 'inline', name),
    'content-length': String(data.byteLength),
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, max-age=3600'
  })
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
})
