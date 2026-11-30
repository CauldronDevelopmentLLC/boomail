// POST /api/messages/export: the checked messages as one gzipped mboxrd file.
// Sizes are checked first, so a download that is too big fails before any
// bytes go out. Then the messages stream through gzip in small batches, each
// its own turn on the IMAP connection, so the rest of the app stays usable.

import { Readable, pipeline } from 'node:stream'
import { createGzip } from 'node:zlib'
import { exportMessages, EXPORT_MAX, EXPORT_MAX_BYTES } from '#shared/api/mail.js'
import { BoomailError } from '#shared/errors.js'
import { mboxEntry, batches, exportName } from './-mbox.js'

const MB = 1024 * 1024

// The same folder twice becomes one group; uids keep their first place.
function groups(list) {
  const out = new Map()
  for (const { folder, uids } of list) {
    if (!out.has(folder)) out.set(folder, new Set())
    for (const u of uids) out.get(folder).add(u)
  }
  return [...out].map(([folder, uids]) => ({ folder, uids: [...uids] }))
}

export default defineApiRoute(exportMessages, async ({ event, body }) => {
  const store = useMailStore(event)
  const wanted = groups(body.folders)
  if (wanted.reduce((n, g) => n + g.uids.length, 0) > EXPORT_MAX) {
    throw new BoomailError('TOO_LARGE', `Download at most ${EXPORT_MAX} messages at a time.`)
  }

  const plan = []
  let total = 0
  for (const { folder, uids } of wanted) {
    const { messages } = await store.summaries(folder, uids)
    for (const m of messages) total += m.size
    if (messages.length) plan.push({ folder, batches: batches(messages) })
  }
  if (total > EXPORT_MAX_BYTES) {
    throw new BoomailError('TOO_LARGE', `These messages hold ${Math.ceil(total / MB)} MB. Download at most ${EXPORT_MAX_BYTES / MB} MB at a time.`)
  }
  if (!plan.length) throw new BoomailError('NOT_FOUND', 'None of these messages exist any more.')

  async function * entries() {
    for (const { folder, batches: list } of plan) {
      for (const uids of list) {
        const r = await store.fetchSources(folder, uids)
        for (const m of r.messages) yield mboxEntry(m.raw, m.internalDate)
      }
    }
  }

  setResponseHeaders(event, {
    'content-type': 'application/gzip',
    'content-disposition': `attachment; filename="${exportName()}"`,
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, no-store'
  })
  // Headers are out by the time a batch fails, so the download just stops.
  return pipeline(Readable.from(entries()), createGzip(), err => {
    if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('boomail: mail.export failed', err)
  })
})
