// The site and user check for the agent routes, from core's useAiSite(event)
// (a Nitro global; tests get the stub from #test/contract.js):
//   { site, enabled, value }: site false -> AI_DISABLED; value is the
//   checked ai.json. enabled (prefs on and a key saved) is checked by the
//   chat route, which also says which of the two is missing.

// Until eslint.config.js lists useAiSite with core's other server globals.

import { BoomailError } from '#shared/errors.js'

export function agentSite(event) {
  const s = useAiSite(event)
  if (!s?.site) throw new BoomailError('AI_DISABLED', 'The assistant is off on this server.')
  return { site: s.value, enabled: !!s.enabled }
}
