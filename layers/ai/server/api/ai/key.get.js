// GET /api/ai/key: whether a key is saved and its last 4 characters. With a
// key, the provider checks it: check 'ok' (with label, limit and usage),
// 'refused' or 'failed' (unreachable). The contract has no way to ask
// without the check yet (contractRequests: ?check).
import { getKey } from '#shared/api/ai.js'
import { requireSite, checkKeyInfo } from '../../../lib/options/server.js'

export default defineApiRoute(getKey, async ({ event }) => {
  const config = useRuntimeConfig(event).ai || {}
  const site = requireSite(useAiSite(event))
  const ai = useAiStore(event)
  const info = await ai.keyInfo()
  if (!info.set) return info
  return { ...info, ...(await checkKeyInfo(config, site, await ai.getKey())) }
})
