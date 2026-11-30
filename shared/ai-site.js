// The AI site file /etc/boomail/ai.json (plan #ai-provider). Core reads it
// at start, checks it with checkSite() and refuses to turn AI on when it is
// bad. Without the file, AI is off for everyone (SITE_OFF). Users pick a
// model and an effort from this list in Options › AI (prefs section "ai").
//
//   {
//     "enabled": true,
//     "provider": "openrouter",
//     "models": [
//       { "id": "meta/muse-ember", "label": "Fast", "default": true },
//       { "id": "openai/gpt-6.2-sol", "label": "Balanced" },
//       { "id": "anthropic/claude-opus-5.5", "label": "Best" }
//     ],
//     "efforts": ["low", "medium", "high"],
//     "pauseAfterToolCalls": 50, "autoCompactAt": 0.8,
//     "compactModel": "meta/muse-ember",
//     "dataCollection": "deny",
//     "authservId": "mail.example.com"
//   }
//
// authservId is the authserv-id our own server writes in
// Authentication-Results. The header digest (read_headers) trusts only the
// topmost such header with this id. Empty: no auth result is trusted.

import * as s from './schema.js'

export const SITE_PATH = '/etc/boomail/ai.json'
export const PROVIDERS = Object.freeze(['openrouter'])
export const EFFORTS = Object.freeze(['low', 'medium', 'high'])

// An OpenRouter model id: "<vendor>/<model>".
export const modelId = s.string({ min: 3, max: 200, pattern: /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/ })

export const siteModel = s.object({
  id: modelId,
  label: s.string({ min: 1, max: 40 }),
  default: s.optional(s.boolean(), false)
})

export const DEFAULT_MODELS = Object.freeze([
  Object.freeze({ id: 'meta/muse-ember', label: 'Fast', default: true }),
  Object.freeze({ id: 'openai/gpt-6.2-sol', label: 'Balanced', default: false }),
  Object.freeze({ id: 'anthropic/claude-opus-5.5', label: 'Best', default: false })
])

export const site = s.object({
  enabled: s.optional(s.boolean(), true),
  provider: s.optional(s.oneOf(PROVIDERS), 'openrouter'),
  models: s.optional(s.array(siteModel, { min: 1, max: 20 }), () => DEFAULT_MODELS.map(m => ({ ...m }))),
  efforts: s.optional(s.array(s.oneOf(EFFORTS), { min: 1, max: EFFORTS.length }), () => [...EFFORTS]),
  pauseAfterToolCalls: s.optional(s.number({ int: true, min: 1, max: 1000 }), 50),
  autoCompactAt: s.optional(s.number({ min: 0.5, max: 0.95 }), 0.8),
  compactModel: s.optional(modelId, 'meta/muse-ember'),
  dataCollection: s.optional(s.oneOf(['deny']), 'deny'),
  authservId: s.optional(s.string({ max: 253, pattern: /^[A-Za-z0-9.-]*$/ }), '')
})

// The site as it is when ai.json is missing.
export const SITE_OFF = Object.freeze({ enabled: false })

export function siteDefaults() {
  return s.check(site, {}).value
}

// check() plus the rules a schema cannot say: exactly one default model,
// no model twice. Returns { ok, value, errors } like check().
export function checkSite(doc) {
  const r = s.check(site, doc)
  if (!r.ok) return r
  const errors = []
  const ids = r.value.models.map(m => m.id)
  if (r.value.models.filter(m => m.default).length !== 1) errors.push({ path: 'models', message: 'Exactly one model must be the default.' })
  ids.forEach((id, i) => { if (ids.indexOf(id) !== i) errors.push({ path: `models[${i}].id`, message: 'Listed twice.' }) })
  return errors.length ? { ok: false, value: undefined, errors } : r
}

// The model the user gets: their pick when the site still lists it, else
// the site default (the options page then shows a notice).
export function pickModel(siteValue, wanted) {
  return siteValue.models.find(m => m.id === wanted)?.id || siteValue.models.find(m => m.default)?.id || siteValue.models[0].id
}
