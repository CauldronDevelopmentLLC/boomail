// GET /api/ai/usage: tokens and cost for one month (default this month, UTC).
import { usage } from '#shared/api/ai.js'
import { currentMonth, summarizeUsage } from '#shared/ai-store.js'
import { requireSite } from '../../../lib/options/server.js'

export default defineApiRoute(usage, async ({ event, query }) => {
  requireSite(useAiSite(event))
  const month = query.month || currentMonth()
  const r = summarizeUsage(await useAiStore(event).readUsage(month), month)
  r.byModel = r.byModel.sort((a, b) => b.cost - a.cost || b.turns - a.turns).slice(0, 100)
  return r
})
