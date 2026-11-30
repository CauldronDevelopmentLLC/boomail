// PUT /api/ai/key: check the key with the provider (AI_KEY_INVALID when it
// refuses), then save it encrypted. Answers the key info, never the key.
import { putKey } from '#shared/api/ai.js'
import { requireSite, requireGoodKey } from '../../../lib/options/server.js'

export default defineApiRoute(putKey, async ({ event, body }) => {
  const config = useRuntimeConfig(event).ai || {}
  const site = requireSite(useAiSite(event))
  const check = await requireGoodKey(config, site, body.key)
  const info = await useAiStore(event).setKey(body.key)
  return { ...info, ...check }
})
