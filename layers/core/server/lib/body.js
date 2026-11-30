// Reads a JSON request body with a size cap, before anything else touches
// it. A Content-Length over the cap, or a body that grows past it, answers
// 413 TOO_LARGE without buffering the rest, so a huge POST cannot exhaust
// memory. Multipart uploads are not read here (defineApiRoute reads only
// bodyType 'json'); their routes cap their own reads.

import { getRequestHeader, getRequestWebStream } from 'h3'
import { BoomailError } from '#shared/errors.js'

export const DEFAULT_MAX_BODY = 64 * 1024

const tooLarge = max => new BoomailError('TOO_LARGE', `The request is larger than ${Math.round(max / 1024)} KB.`)

export async function readJsonBody(event, max = DEFAULT_MAX_BODY) {
  const declared = getRequestHeader(event, 'content-length')
  if (declared !== undefined && declared !== '') {
    const n = Number(declared)
    if (!Number.isFinite(n) || n < 0) throw new BoomailError('BAD_REQUEST', 'Bad Content-Length.')
    if (n > max) throw tooLarge(max)
  }
  const stream = getRequestWebStream(event)
  if (!stream) return undefined
  const reader = stream.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      throw tooLarge(max)
    }
    chunks.push(value)
  }
  if (!size) return undefined
  const text = Buffer.concat(chunks.map(c => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8')
  try {
    return JSON.parse(text)
  } catch {
    throw new BoomailError('BAD_REQUEST', 'The request body is not valid JSON.')
  }
}
