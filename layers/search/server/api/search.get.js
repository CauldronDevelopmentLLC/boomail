// GET /api/search: search one folder and return one page of list rows,
// newest first.

import { search } from '#shared/api/search.js'

export default defineApiRoute(search, async ({ event, query }) => {
  const store = useMailStore(event)
  const found = await store.search(query.folder, { q: query.q, where: query.where, filter: query.filter })
  const start = (query.page - 1) * query.size
  const uids = found.uids.slice(start, start + query.size)
  const rows = uids.length ? await store.summaries(query.folder, uids) : { messages: [] }
  return {
    folder: query.folder,
    uidValidity: found.uidValidity,
    total: found.uids.length,
    page: query.page,
    size: query.size,
    threaded: false,
    messages: rows.messages
  }
})
