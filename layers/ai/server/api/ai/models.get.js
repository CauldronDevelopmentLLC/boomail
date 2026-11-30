// GET /api/ai/models: the site models joined with the provider's live list
// (names, prices, context lengths, reasoning, and whether the key can use
// each one with tools), the efforts, and a notice when the user's pick falls
// back to the default.
import { models } from '#shared/api/ai.js'
import { requireSite, liveModels, joinModels } from '../../../lib/options/server.js'

export default defineApiRoute(models, async ({ event }) => {
  const config = useRuntimeConfig(event).ai || {}
  const site = requireSite(useAiSite(event))
  const key = await useAiStore(event).getKey()
  const live = await liveModels(config, site, key)
  const wanted = usePrefs(event, 'ai').get().model || ''
  return joinModels(site, live, { hasKey: !!key, wanted })
})
