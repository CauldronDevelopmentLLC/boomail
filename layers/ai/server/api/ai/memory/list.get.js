// GET /api/ai/memory/list: every memory file, user and instructions first.
import { listMemory } from '#shared/api/ai.js'
import { requireSite } from '../../../../lib/options/server.js'

export default defineApiRoute(listMemory, async ({ event }) => {
  requireSite(useAiSite(event))
  return { files: (await useAiStore(event).list()).slice(0, 10000) }
})
