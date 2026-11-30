// correspondence: the mail with one address or one domain, as the
// correspondence view finds it: a From/To/Cc ("people") search in every
// folder, each hit checked against its own addresses ("@example.com" must
// not match "@example.com.evil"). out: From is one of the user's addresses.

import { BoomailError } from '#shared/errors.js'
import { formatRef, RESULT_MAX_CHARS } from '#shared/ai-tools.js'
import { folderMap, summariesOf, mineOf, byDateDesc, newestUids } from './helpers.js'

const PER_FOLDER_MAX = 5000
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/

function who(args) {
  const bad = field => new BoomailError('BAD_REQUEST', 'Give one email address or one domain such as example.com.', { field })
  if (args.address) {
    let v = String(args.address).trim().toLowerCase()
    const lt = v.lastIndexOf('<'), gt = v.indexOf('>', lt)
    if (lt >= 0 && gt > lt) v = v.slice(lt + 1, gt).trim()
    v = v.replace(/^mailto:/, '')
    const at = v.lastIndexOf('@')
    if (at <= 0 || /[\s<>()@,;:"]/.test(v.slice(0, at)) || !DOMAIN.test(v.slice(at + 1))) throw bad('address')
    return { kind: 'address', value: v }
  }
  if (args.domain) {
    const v = String(args.domain).trim().toLowerCase().replace(/^@/, '')
    if (!DOMAIN.test(v)) throw bad('domain')
    return { kind: 'domain', value: v }
  }
  throw bad('address')
}

export default {
  name: 'correspondence',
  async run(ctx, args) {
    const store = ctx.mailStore
    const w = who(args)
    const low = a => String(a?.address || '').toLowerCase()
    const is = w.kind === 'address' ? a => low(a) === w.value : a => { const s = low(a); return s.slice(s.lastIndexOf('@') + 1) === w.value }
    const q = w.kind === 'address' ? w.value : `@${w.value}`
    const mine = mineOf(ctx)
    const rows = []
    const folders = []
    for (const folder of (await folderMap(store)).folders) {
      if (ctx.signal?.aborted) break
      let s
      try {
        const r = await store.search(folder, { q, where: 'people' })
        s = await summariesOf(store, folder, newestUids(r.uids, PER_FOLDER_MAX))
        s.uidValidity ??= r.uidValidity
      } catch {
        continue
      }
      let n = 0
      for (const m of s.messages) {
        if (!(m.from.some(is) || m.to.some(is) || m.cc.some(is))) continue
        n++
        rows.push({ folder, uidValidity: s.uidValidity, m, out: m.from.some(a => mine(a)) })
      }
      if (n) folders.push({ folder, count: n })
    }
    rows.sort((a, b) => byDateDesc(a.m, b.m))
    const result = {
      untrusted: true,
      kind: w.kind,
      who: w.value.slice(0, 254),
      first: rows.length ? rows[rows.length - 1].m.date : null,
      last: rows.length ? rows[0].m.date : null,
      received: rows.filter(r => !r.out).length,
      sent: rows.filter(r => r.out).length,
      folders: folders.sort((a, b) => b.count - a.count).slice(0, 500),
      lastSubjects: rows.slice(0, 5).map(r => ({
        ref: formatRef({ folder: r.folder, uidValidity: r.uidValidity, uid: r.m.uid }),
        date: r.m.date,
        subject: String(r.m.subject || '').slice(0, 2000),
        direction: r.out ? 'out' : 'in'
      }))
    }
    // The schema has no truncated: keep the folders that hold the most.
    while (result.folders.length && JSON.stringify(result).length > RESULT_MAX_CHARS - 500) result.folders.pop()
    return result
  }
}
