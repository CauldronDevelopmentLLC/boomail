// read_thread: the conversation a message belongs to, by References and
// In-Reply-To, across its folder, Sent and INBOX. Oldest first, quotes and
// signatures cut, the newest maxMessages kept, each body whole up to
// TEXT_MAX_CHARS. Over the result budget, the oldest messages are left out
// whole (never the newest or the asked one); only when what is left still
// does not fit is the longest body cut, with nextOffset for read_message.
//
// IMAP HEADER search matches substrings, so every hit is checked against its
// own Message-ID, References and In-Reply-To before it counts. The same
// message in two folders (sent to oneself) is shown once.

import { RESULT_MAX_CHARS, TEXT_MAX_CHARS } from '#shared/ai-tools.js'
import { buildEnvelope, fitEnvelopeSize } from '../../envelope/envelope.js'
import { rawHeaderList } from '../../envelope/mime.js'
import { refOrThrow, goneError, folderMap, headersOf, messageIdsIn, mineOf } from './helpers.js'

const MAX_IDS = 20
const FIT = RESULT_MAX_CHARS - 500

function threadInfo(raw) {
  const list = rawHeaderList(raw)
  const get = k => list.find(h => h.key === k)?.value || ''
  const date = new Date(get('date'))
  return {
    id: messageIdsIn(get('message-id'))[0] || null,
    refs: messageIdsIn(get('references')),
    inReplyTo: messageIdsIn(get('in-reply-to')),
    time: Number.isNaN(date.getTime()) ? 0 : date.getTime()
  }
}

async function candidates(store, folder, ids, root, own) {
  const uids = new Set()
  const find = async header => { for (const u of (await store.search(folder, { q: '', where: 'all', header })).uids) uids.add(u) }
  for (const id of ids) {
    await find({ name: 'Message-ID', value: id })
    await find({ name: 'In-Reply-To', value: id })
  }
  for (const id of new Set([root, own].filter(Boolean))) await find({ name: 'References', value: id })
  return [...uids]
}

export default {
  name: 'read_thread',
  async run(ctx, args) {
    const store = ctx.mailStore
    const max = args.maxMessages ?? 20
    const r = refOrThrow(args.ref)
    let start
    try {
      start = await store.fetchHeaders(r.folder, [r.uid])
    } catch (e) {
      if (e?.code === 'NOT_FOUND') throw goneError(args.ref)
      throw e
    }
    const own = start.headers.find(h => h.uid === r.uid)
    if (!own || start.uidValidity !== r.uidValidity) throw goneError(args.ref)
    const info = threadInfo(own.raw)
    const root = info.refs[0] || info.inReplyTo[0] || info.id
    const ancestors = [...new Set([...info.refs, ...info.inReplyTo])]
    const ids = [...new Set([root, ...ancestors.slice(-MAX_IDS), info.id].filter(Boolean))]
    const known = new Set(ids)

    const map = await folderMap(store)
    const folders = [...new Set([r.folder, ...map.sent, map.inbox])].filter(f => f === r.folder || map.folders.includes(f))
    const found = [{ folder: r.folder, uidValidity: r.uidValidity, uid: r.uid, ...info }]
    const seen = new Set(info.id ? [info.id] : [])
    if (ids.length) {
      for (const folder of folders) {
        if (ctx.signal?.aborted) break
        let hits
        try {
          hits = await candidates(store, folder, ids, root, info.id)
        } catch (e) {
          if (folder === r.folder) throw e
          continue
        }
        hits = hits.filter(u => !(folder === r.folder && u === r.uid))
        if (!hits.length) continue
        const got = await headersOf(store, folder, hits)
        for (const h of got.headers) {
          const t = threadInfo(h.raw)
          const linked = (t.id && known.has(t.id)) || t.refs.some(x => known.has(x)) || t.inReplyTo.some(x => known.has(x))
          if (!linked) continue
          if (t.id && seen.has(t.id)) continue
          if (t.id) seen.add(t.id)
          found.push({ folder, uidValidity: got.uidValidity, uid: h.uid, ...t })
        }
      }
    }

    found.sort((a, b) => a.time - b.time)
    const total = found.length
    const keep = found.slice(-max)
    const mine = mineOf(ctx)
    const messages = []
    for (const m of keep) {
      let fetched
      try {
        fetched = await store.fetchMessage(m.folder, m.uid)
      } catch (e) {
        if (e?.code === 'NOT_FOUND') continue
        throw e
      }
      if (fetched.uidValidity !== m.uidValidity) continue
      messages.push(await buildEnvelope({
        folder: m.folder, fetched, maxChars: TEXT_MAX_CHARS, quoted: false,
        authservId: ctx.site?.authservId || '', mine, fitTo: 0
      }))
    }

    const result = { ref: args.ref, untrusted: true, total, messages, truncated: total > keep.length }
    const size = () => JSON.stringify(result).length
    // Leave out the oldest whole messages, keeping the newest and the asked one.
    while (size() > FIT) {
      const i = messages.findIndex((e, k) => k < messages.length - 1 && e.ref !== args.ref)
      if (i < 0) break
      messages.splice(i, 1)
      result.truncated = true
    }
    // Still too big: cut the longest body again (textPart keeps nextOffset).
    while (size() > FIT) {
      const e = messages.reduce((a, b) => (b.body.text.length > a.body.text.length ? b : a), messages[0])
      const before = e ? e.body.text.length : 0
      if (!before) break
      fitEnvelopeSize(e, JSON.stringify(e).length - (size() - FIT))
      if (e.body.text.length >= before) break
      result.truncated = true
    }
    return result
  }
}
