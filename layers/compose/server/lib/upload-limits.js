// Limits for POST /api/attachments, so one user cannot fill the disk or the
// server's memory:
//   - one request body is at most MAX_REQUEST_BYTES; a bigger Content-Length
//     is refused before reading, and a stream that grows past it is cut off;
//   - one session holds at most MAX_SESSION_FILES uploads and
//     MAX_SESSION_BYTES bytes in all (twice the 40 MB message limit).
// Uploads are deleted when removed, sent, at logout or after 24 h (core).

import { getRequestHeader, getRequestWebStream } from 'h3'
import { BoomailError } from '#shared/errors.js'
import { MAX_BYTES, formatSize } from '../../stores/drafts-size.js'

// One 40 MB message worth of data plus room for the multipart framing.
export const MAX_REQUEST_BYTES = MAX_BYTES + 1024 * 1024
export const MAX_SESSION_BYTES = 2 * MAX_BYTES
export const MAX_SESSION_FILES = 50

const tooLarge = () => new BoomailError('TOO_LARGE',
  `One upload can be at most ${formatSize(MAX_REQUEST_BYTES)}. Add large files one at a time.`, { field: 'files' })

// The request body as bytes, never more than cap. Throws TOO_LARGE as soon
// as Content-Length or the stream says it is bigger.
export async function readCappedBody(event, cap = MAX_REQUEST_BYTES) {
  const declared = Number(getRequestHeader(event, 'content-length'))
  if (Number.isFinite(declared) && declared > cap) throw tooLarge()
  const stream = getRequestWebStream(event)
  if (!stream) return new Uint8Array(0)
  const reader = stream.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > cap) {
      await reader.cancel().catch(() => {})
      throw tooLarge()
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

// The files in a multipart/form-data body, as [{ name, type, data }].
export async function parseFiles(body, contentType, field = 'files') {
  if (!/^multipart\/form-data/i.test(contentType || '')) {
    throw new BoomailError('BAD_REQUEST', 'Send the files as multipart/form-data.', { field })
  }
  let form
  try {
    form = await new Response(body, { headers: { 'content-type': contentType } }).formData()
  } catch {
    throw new BoomailError('BAD_REQUEST', 'The upload is not valid form data.', { field })
  }
  const out = []
  for (const v of form.getAll(field)) {
    if (typeof v === 'string') continue
    out.push({ name: v.name, type: v.type, data: new Uint8Array(await v.arrayBuffer()) })
  }
  return out
}

// Refuse uploads that would take the session past its file count or total
// size. existing: the session's upload list [{ size }]; sizes: the new files.
export function checkSessionRoom(existing, sizes = []) {
  if (existing.length + Math.max(sizes.length, 1) > MAX_SESSION_FILES) {
    throw new BoomailError('TOO_LARGE',
      `You can have at most ${MAX_SESSION_FILES} attachments at a time. Remove some or send the message first.`, { field: 'files' })
  }
  const used = existing.reduce((n, u) => n + u.size, 0)
  const adding = sizes.reduce((n, s) => n + s, 0)
  if (used + adding > MAX_SESSION_BYTES) {
    const left = Math.max(0, MAX_SESSION_BYTES - used)
    throw new BoomailError('TOO_LARGE',
      `Your uploads can total at most ${formatSize(MAX_SESSION_BYTES)}. ${formatSize(left)} is left. Remove some or send the message first.`,
      { field: 'files' })
  }
}
