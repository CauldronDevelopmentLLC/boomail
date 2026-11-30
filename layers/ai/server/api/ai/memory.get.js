// GET /api/ai/memory: one memory file (empty text when missing).
import { getMemory } from '#shared/api/ai.js'
import { requireSite, memoryKeyArg } from '../../../lib/options/server.js'

export default defineApiRoute(getMemory, async ({ event, query }) => {
  requireSite(useAiSite(event))
  return useAiStore(event).read(query.scope, memoryKeyArg(query.scope, query.key))
})
