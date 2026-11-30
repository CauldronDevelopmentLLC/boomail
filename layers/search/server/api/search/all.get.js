// GET /api/search/all: search every subscribed folder (search-all.js).

import { all } from '#shared/api/search.js'
import { searchAll } from '../../utils/search-all.js'

export default defineApiRoute(all, ({ event, session, query }) => searchAll.run(useMailStore(event), session.id, query))
