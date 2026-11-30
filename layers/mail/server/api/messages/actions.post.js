// POST /api/messages/actions: move, copy, delete, seen, unseen, flag, unflag.
// Delete moves to Trash; in Trash the adapter removes the messages.
// next and previous are the neighbours of the last uid in the list order,
// found before the action and skipping the uids acted on.

import { actions } from '#shared/api/mail.js'
import { BoomailError } from '#shared/errors.js'

const PAGE = 500
const FLAGS = {
  seen: { add: ['seen'] },
  unseen: { remove: ['seen'] },
  flag: { add: ['flagged'] },
  unflag: { remove: ['flagged'] }
}

// The uids of the folder in list order, read until the last uid and one
// row past it are known.
async function neighbours(store, body) {
  const last = body.uids[body.uids.length - 1]
  const skip = new Set(body.uids)
  const order = []
  let found = -1
  for (let page = 1; ; page++) {
    const r = await store.listMessages(body.folder, { sort: body.sort, dir: body.dir, page, size: PAGE, thread: body.thread })
    for (const m of r.messages) order.push(m.uid)
    if (found < 0) found = order.indexOf(last)
    const done = r.messages.length < PAGE || order.length >= r.total
    if (done) break
    if (found >= 0 && order.slice(found + 1).some(u => !skip.has(u))) break
  }
  if (found < 0) return { next: null, previous: null }
  const next = order.slice(found + 1).find(u => !skip.has(u)) ?? null
  const previous = order.slice(0, found).reverse().find(u => !skip.has(u)) ?? null
  return { next, previous }
}

export default defineApiRoute(actions, async ({ event, body }) => {
  const store = useMailStore(event)
  const { folder, uids, action, target } = body

  if (action === 'move' || action === 'copy') {
    if (!target) throw new BoomailError('BAD_REQUEST', 'Pick a target folder.', { field: 'target' })
    if (target === folder) throw new BoomailError('BAD_REQUEST', 'The target is the same folder.', { field: 'target' })
  }

  const near = await neighbours(store, body)

  if (action === 'move') await store.moveMessages(folder, uids, target)
  else if (action === 'copy') await store.copyMessages(folder, uids, target)
  else if (action === 'delete') await store.deleteMessages(folder, uids)
  else await store.setFlags(folder, uids, FLAGS[action])

  return { count: uids.length, ...near }
})
