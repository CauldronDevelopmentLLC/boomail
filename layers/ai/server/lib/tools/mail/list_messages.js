// list_messages: one folder's rows, newest first. With unseenOnly, since or
// before it searches the folder (newest first) and reads the page's rows.

import { fitRows } from '#shared/ai-tools.js'
import { mailRow, summariesOf } from './helpers.js'

export default {
  name: 'list_messages',
  async run(ctx, args) {
    const { folder, unseenOnly = false, since, before, page = 1, size = 20 } = args
    const store = ctx.mailStore
    let uidValidity, total, messages
    if (unseenOnly || since || before) {
      const opts = { q: '', where: 'all' }
      if (unseenOnly) opts.unseen = true
      if (since) opts.since = since
      if (before) opts.before = before
      const r = await store.search(folder, opts)
      total = r.uids.length
      const s = await summariesOf(store, folder, r.uids.slice((page - 1) * size, page * size))
      uidValidity = r.uidValidity
      messages = s.messages
    } else {
      const r = await store.listMessages(folder, { sort: 'date', dir: 'desc', page, size, thread: false, q: '' })
      ;({ uidValidity, total, messages } = r)
    }
    const rows = messages.map(m => mailRow(folder, uidValidity, m))
    return fitRows({ untrusted: true, folder, page, size, total, rows, truncated: false })
  }
}
