// followups: conversations waiting on someone, in the last `days` days.
//   awaiting_reply  mail the user sent (Sent, or folder) that no one else
//                   has answered: no message from someone else in INBOX or
//                   that folder names it in In-Reply-To or References.
//   unanswered      mail to the user (INBOX, or folder) from someone else,
//                   not marked answered, not list or automatic mail, and not
//                   named by any reply of the user's in Sent.
// Rows carry ageDays and come longest waiting first.

import { fitRows } from '#shared/ai-tools.js'
import { rawHeaderList } from '../../envelope/mime.js'
import { parseAddressList } from '../../envelope/headers.js'
import { folderMap, summariesOf, headersOf, mailRow, messageIdsIn, mineOf, isoDayOf, ageDaysOf, newestUids, DAY_MS } from './helpers.js'

const SOURCE_MAX = 500
const REPLY_SCAN_MAX = 5000
const ROWS_MAX = 100

function headerInfo(raw) {
  const list = rawHeaderList(raw)
  const get = k => list.find(h => h.key === k)?.value ?? null
  const auto = get('auto-submitted')
  return {
    id: messageIdsIn(get('message-id'))[0] || null,
    links: [...messageIdsIn(get('in-reply-to')), ...messageIdsIn(get('references'))],
    from: parseAddressList(get('from')),
    bulk: !!(get('list-id') || get('list-unsubscribe') || /^\s*(bulk|list|junk)\b/i.test(get('precedence') || '') ||
      (auto && !/^\s*no\b/i.test(auto)))
  }
}

// Message-IDs that replies in these folders name, from senders that pass.
async function repliedIds(store, folders, since, fromOk, signal) {
  const ids = new Set()
  for (const folder of folders) {
    if (signal?.aborted) break
    try {
      const r = await store.search(folder, { q: '', where: 'all', since })
      const got = await headersOf(store, folder, newestUids(r.uids, REPLY_SCAN_MAX))
      for (const h of got.headers) {
        const t = headerInfo(h.raw)
        if (fromOk(t.from)) for (const id of t.links) ids.add(id)
      }
    } catch {
      // A folder that cannot be read adds no replies.
    }
  }
  return ids
}

export default {
  name: 'followups',
  async run(ctx, args) {
    const store = ctx.mailStore
    const { direction, days = 14 } = args
    const now = Date.now()
    const since = isoDayOf(now - days * DAY_MS)
    const mine = mineOf(ctx)
    const anyMine = list => list.some(a => mine(a))
    const map = await folderMap(store)
    const awaiting = direction === 'awaiting_reply'
    const sources = args.folder ? [args.folder] : awaiting ? map.sent : [map.inbox]
    const replyFolders = awaiting ? [...new Set([map.inbox, ...(args.folder ? [args.folder] : [])])] : map.sent
    const replied = await repliedIds(store, replyFolders, since, awaiting ? list => !anyMine(list) : anyMine, ctx.signal)

    const rows = []
    let truncated = false
    for (const folder of sources) {
      if (ctx.signal?.aborted) break
      const r = await store.search(folder, { q: '', where: 'all', since })
      if (r.uids.length > SOURCE_MAX) truncated = true
      const uids = newestUids(r.uids, SOURCE_MAX)
      const s = await summariesOf(store, folder, uids)
      const info = new Map((await headersOf(store, folder, uids)).headers.map(h => [h.uid, headerInfo(h.raw)]))
      const uidValidity = s.uidValidity ?? r.uidValidity
      for (const m of s.messages) {
        const t = info.get(m.uid)
        if (!t || m.flags.draft) continue
        if (t.id && replied.has(t.id)) continue
        if (awaiting) {
          if (!anyMine(m.from)) continue
          const to = [...m.to, ...m.cc]
          if (!to.length || to.every(a => mine(a))) continue
        } else if (anyMine(m.from) || m.flags.answered || t.bulk) continue
        rows.push({ ...mailRow(folder, uidValidity, m), ageDays: ageDaysOf(m.date, now) })
      }
    }
    rows.sort((a, b) => b.ageDays - a.ageDays || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    if (rows.length > ROWS_MAX) truncated = true
    return fitRows({ untrusted: true, direction, days, rows: rows.slice(0, ROWS_MAX), truncated })
  }
}
