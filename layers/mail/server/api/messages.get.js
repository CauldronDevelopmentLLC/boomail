// GET /api/messages: one page of the message list.
// The adapter runs server SORT, or THREAD=REFERENCES when thread is on.
// q (the list toolbar's quick filter) limits it to Subject, From or To
// matches, still on the server, so a big folder is never fetched whole.

import { list } from '#shared/api/mail.js'

export default defineApiRoute(list, async ({ event, query }) => {
  const r = await useMailStore(event).listMessages(query.folder, {
    sort: query.sort, dir: query.dir, page: query.page, size: query.size, thread: query.thread, q: query.q
  })
  return {
    folder: query.folder,
    uidValidity: r.uidValidity,
    total: r.total,
    page: query.page,
    size: query.size,
    threaded: query.thread,
    messages: r.messages
  }
})
