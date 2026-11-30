// The message refs in a tool result or request: every "ref" value in its
// JSON text. They are what the done event lists as sent to the provider.

import { parseRef, formatRef } from '#shared/ai-tools.js'

const REF_KEY = /"ref"\s*:\s*"((?:[^"\\]|\\.){5,1100})"/g

export function agentRefsIn(text) {
  const s = String(text ?? '')
  const out = []
  // A result cut by toolResultText() holds its JSON as an escaped string.
  if (s.includes('"partial"')) {
    try {
      const partial = JSON.parse(s).partial
      if (typeof partial === 'string') out.push(...agentRefsIn(partial))
    } catch { /* not JSON */ }
  }
  for (const m of s.matchAll(REF_KEY)) {
    let v
    try { v = JSON.parse(`"${m[1]}"`) } catch { continue }
    const r = parseRef(v)
    if (r) out.push(formatRef(r))
  }
  return out
}
