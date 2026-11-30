// attachment_text: the text of one attachment (PDF, DOCX, text), fetched with
// fetchPart, returned in parts with textPart(). The result is untrusted mail
// data.
//
// Parts: the whole text is extracted (within the extraction caps of
// attachment-text.js), then textPart(text, offset, maxChars) picks one part.
// chars is the whole extracted length, nextOffset where the next part starts
// (null at the end). Extraction is repeatable (same bytes, same text), and a
// message's bytes never change under the same uidValidity and uid, so offsets
// stay valid across calls.
//
// truncated is true when nextOffset is set (more to read), and ALSO on the
// last part (nextOffset null) when extraction itself stopped at a cap (50
// pages or 1M characters): the document holds text the agent cannot reach.
// truncated: true with nextOffset: null means exactly that.
//
// Cache: paging a large PDF would re-run pdfjs in a worker for every part, so
// the extracted text is kept for a few minutes per (user, ref, part): at most
// TEXT_CACHE.entries entries of at most TEXT_CACHE.maxChars characters each
// (about 2 MB of string each), oldest dropped first. Larger texts are not
// cached. The key holds the user, so one user never reads another's entry.

import { BoomailError } from '#shared/errors.js'
import { RESULT_MAX_CHARS, TEXT_MAX_CHARS, textPart } from '#shared/ai-tools.js'
import { decodeAttachmentPart, extractAttachmentText } from '../../attachment-text.js'
import { actCut, actRef, actStaleRef } from './common.js'

const PART = /^\d{1,4}(\.\d{1,4}){0,20}$/

export const TEXT_CACHE = Object.freeze({ entries: 5, maxChars: 1000000, ttlMs: 5 * 60 * 1000 })

const cache = new Map() // key -> { at, name, type, text, capped }

function cacheGet(key, now = Date.now()) {
  for (const [k, v] of cache) if (now - v.at > TEXT_CACHE.ttlMs) cache.delete(k)
  return cache.get(key) || null
}

function cachePut(key, value) {
  if (value.text.length > TEXT_CACHE.maxChars) return
  cache.delete(key)
  cache.set(key, { ...value, at: Date.now() })
  while (cache.size > TEXT_CACHE.entries) cache.delete(cache.keys().next().value)
}

// Tests: the number of cached texts, and a way to empty the cache.
export const attachmentCacheSize = () => cache.size
export const clearAttachmentCache = () => cache.clear()

async function extract(ctx, ref, part, r) {
  let status
  try { status = await ctx.mailStore.status(r.folder) } catch (e) {
    if (e?.code === 'NOT_FOUND') throw actStaleRef(ref)
    throw e
  }
  if (status.uidValidity !== r.uidValidity) throw actStaleRef(ref)
  const key = `${ctx.session?.user ?? ''}\u0000${ref}\u0000${part}`
  const hit = cacheGet(key)
  if (hit) return hit
  let fetched
  try { fetched = await ctx.mailStore.fetchPart(r.folder, r.uid, part) } catch (e) {
    if (e?.code === 'NOT_FOUND') throw new BoomailError('NOT_FOUND', `Message ${ref} has no part ${part}, or it is gone.`, { field: 'part' })
    throw e
  }
  const p = decodeAttachmentPart(fetched)
  const x = await extractAttachmentText(p.data, { type: p.type, name: p.name, charset: p.charset, signal: ctx.signal })
  const value = { name: actCut(p.name, 1000), type: actCut(p.type, 200), text: x.text, capped: x.capped }
  cachePut(key, value)
  return value
}

export default {
  name: 'attachment_text',
  async run(ctx, { ref, part, offset = 0, maxChars = TEXT_MAX_CHARS }) {
    const r = actRef(ref)
    if (!PART.test(part)) throw new BoomailError('BAD_REQUEST', 'Use a part id from the attachments list of read_message, for example "2".', { field: 'part' })
    const x = await extract(ctx, ref, part, r)
    // Escaping can make the JSON longer than the text: take a smaller part
    // until it fits, so nextOffset still points at the first unread character.
    let max = Math.min(maxChars, TEXT_MAX_CHARS)
    for (;;) {
      const t = textPart(x.text, offset, max)
      const result = {
        ref, part, untrusted: true, name: x.name, type: x.type,
        text: t.text, chars: t.chars, offset: t.offset, nextOffset: t.nextOffset,
        truncated: t.truncated || x.capped
      }
      if (JSON.stringify(result).length <= RESULT_MAX_CHARS - 200 || max <= 200) return result
      max = Math.max(200, Math.floor(max * 0.8))
    }
  }
}
