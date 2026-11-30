// PUT /api/ai/memory: replace one memory file. TOO_LARGE over the scope's
// cap; empty text deletes an address or domain file.
import { putMemory } from '#shared/api/ai.js'
import { checkMemoryText } from '#shared/ai-store.js'
import { requireSite, memoryKeyArg } from '../../../lib/options/server.js'

export default defineApiRoute(putMemory, async ({ event, body }) => {
  requireSite(useAiSite(event))
  checkMemoryText(body.scope, body.text)
  return useAiStore(event).write(body.scope, memoryKeyArg(body.scope, body.key), body.text)
})
