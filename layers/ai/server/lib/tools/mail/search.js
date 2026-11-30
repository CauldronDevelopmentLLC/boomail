// search: one folder or every folder ("*"). Counts per folder, then one page
// of rows, grouped by folder in tree order, newest first in each.
//
// MailStore.search takes one text criterion (q, where), so from and to
// become extra searches whose uids are intersected. hasAttachment filters on
// the rows' attachment mark after the search (no BODYSTRUCTURE): at most
// SCAN_MAX newest matches per folder are checked; more sets truncated.

import { fitRows } from '#shared/ai-tools.js'
import { mailRow, summariesOf, folderMap, newestUids } from './helpers.js'

const SCAN_MAX = 2000

function criteria(args) {
  const base = { q: args.text || '', where: args.text ? args.where || 'all' : 'all' }
  for (const k of ['since', 'before', 'unseen', 'flagged']) if (args[k] !== undefined) base[k] = args[k]
  const extras = []
  for (const k of ['from', 'to']) {
    if (!args[k]) continue
    if (!base.q) { base.q = args[k]; base.where = k } else extras.push({ q: args[k], where: k })
  }
  return { base, extras }
}

async function matchFolder(store, folder, args, { base, extras }) {
  const filter = args.hasAttachment !== undefined
  if (args.countOnly && !extras.length && !filter) {
    const r = await store.search(folder, { ...base, countOnly: true })
    return { folder, uidValidity: r.uidValidity, uids: [], count: r.count ?? r.uids.length, limited: false, rows: null }
  }
  const r = await store.search(folder, base)
  let uids = r.uids
  for (const extra of extras) {
    const keep = new Set((await store.search(folder, extra)).uids)
    uids = uids.filter(u => keep.has(u))
  }
  let limited = false, rows = null
  if (filter) {
    limited = uids.length > SCAN_MAX
    const s = await summariesOf(store, folder, newestUids(uids, SCAN_MAX))
    const hit = s.messages.filter(m => !!m.attachment === args.hasAttachment)
    rows = new Map(hit.map(m => [m.uid, m]))
    uids = hit.map(m => m.uid)
  }
  return { folder, uidValidity: r.uidValidity, uids, count: uids.length, limited, rows }
}

export default {
  name: 'search',
  async run(ctx, args) {
    const store = ctx.mailStore
    const { page = 1, size = 20 } = args
    const crit = criteria(args)
    const all = args.folder === '*'
    const folders = all ? (await folderMap(store)).folders : [args.folder]
    const hits = []
    for (const folder of folders) {
      if (ctx.signal?.aborted) break
      if (!all) { hits.push(await matchFolder(store, folder, args, crit)); continue }
      try {
        hits.push(await matchFolder(store, folder, args, crit))
      } catch {
        // One folder that cannot be searched does not stop the others.
      }
    }
    const counts = hits.filter(h => !all || h.count > 0).map(h => ({ folder: h.folder, count: h.count })).slice(0, 5000)
    const total = hits.reduce((n, h) => n + h.count, 0)
    const result = { untrusted: true, page, size, total, counts, rows: [], truncated: hits.some(h => h.limited) }
    if (args.countOnly) return fitRows(fitRows(result), 'counts')

    // The page across folders, then its rows, folder by folder.
    const flat = hits.flatMap(h => h.uids.map(uid => ({ h, uid })))
    const slice = flat.slice((page - 1) * size, page * size)
    const byFolder = new Map()
    for (const x of slice) {
      if (!byFolder.has(x.h)) byFolder.set(x.h, [])
      byFolder.get(x.h).push(x.uid)
    }
    for (const [h, uids] of byFolder) {
      let list
      if (h.rows) list = uids.map(u => h.rows.get(u)).filter(Boolean)
      else {
        const s = await summariesOf(store, h.folder, uids)
        if (s.uidValidity) h.uidValidity = s.uidValidity
        list = s.messages
      }
      result.rows.push(...list.map(m => mailRow(h.folder, h.uidValidity, m)))
    }
    return fitRows(fitRows(result), 'counts')
  }
}
