import { list } from '#shared/api/folders.js'

export default defineApiRoute(list, ({ event, query }) => useMailStore(event).listFolders({ sizes: query.sizes }))
