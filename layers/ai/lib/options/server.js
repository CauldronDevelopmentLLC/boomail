// What the Options › AI routes share (server only): the site check, the
// provider's key check and the join of the site models with the provider's
// live list. Never logs or returns the key.

import * as s from '#shared/schema.js'
import { BoomailError, isBoomailError } from '#shared/errors.js'
import { providerModel, keyCheck } from '#shared/ai-provider.js'
import { MEMORY_SCOPES } from '#shared/ai-store.js'
import { optionsProvider } from './provider.js'

// config is the run-time config section "ai" (layers/ai/nuxt.config.js).
// Routes pass useRuntimeConfig(event).ai and useAiSite(event): Nitro's
// auto-imports reach only server/ files, not this one.

// aiSite: useAiSite(event). The checked ai.json, or AI_DISABLED when it
// turns AI off for everyone. These routes work while AI is off for the
// user: Options › AI turns it on.
export function requireSite(aiSite) {
  if (!aiSite?.site) throw new BoomailError('AI_DISABLED', 'The assistant is off on this server.')
  return aiSite.value
}

export function provider(config, site) {
  return optionsProvider({ config, site })
}

const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : v ?? null)

// The provider's view of a key as keyInfo fields: check 'ok' with label,
// limit and usage; 'refused' when it refused the key; 'failed' when it
// could not be asked (or answered nonsense).
export async function checkKeyInfo(config, site, key) {
  let r
  try {
    const p = await provider(config, site)
    r = s.check(keyCheck, await p.checkKey(key))
  } catch (err) {
    return { check: err?.code === 'AI_KEY_INVALID' ? 'refused' : 'failed' }
  }
  if (!r.ok) return { check: 'failed' }
  if (!r.value.ok) return { check: 'refused' }
  return { label: clip(r.value.label, 200), limit: r.value.limit ?? null, usage: r.value.usage ?? null, check: 'ok' }
}

// PUT /api/ai/key: AI_KEY_INVALID when the provider refuses the key. Other
// provider errors (AI_PROVIDER, AI_BUSY) pass through.
export async function requireGoodKey(config, site, key) {
  const p = await provider(config, site)
  let r
  try {
    r = await p.checkKey(key)
  } catch (err) {
    if (isBoomailError(err)) throw err
    throw new BoomailError('AI_PROVIDER', 'Could not reach the AI provider to check the key.')
  }
  const c = s.check(keyCheck, r)
  if (!c.ok) throw new BoomailError('AI_PROVIDER', 'The AI provider sent a bad key check.')
  if (!c.value.ok) throw new BoomailError('AI_KEY_INVALID', 'The AI provider refused this key.', { field: 'key' })
  return { label: clip(c.value.label, 200), limit: c.value.limit ?? null, usage: c.value.usage ?? null, check: 'ok' }
}

// The provider's models, or null when it could not be asked. Bad entries
// are dropped.
export async function liveModels(config, site, key) {
  try {
    const p = await provider(config, site)
    const list = await p.listModels(key || null)
    if (!Array.isArray(list)) return null
    return list.map(m => s.check(providerModel, m)).filter(r => r.ok).map(r => r.value)
  } catch {
    return null
  }
}

// GET /api/ai/models from the site models, the live list (null: unknown),
// whether a key is saved and the user's pick (prefs ai.model, '' = default).
// available: the key can use the model with tools. notice: the pick left the
// site or the provider (model_gone), or the key cannot use it
// (model_unavailable); either way the default is used.
export function joinModels(site, live, { hasKey = false, wanted = '' } = {}) {
  const byId = Array.isArray(live) ? new Map(live.map(m => [m.id, m])) : null
  const models = site.models.map(m => {
    const l = byId?.get(m.id)
    return {
      id: m.id,
      label: m.label,
      name: clip(l?.name, 200) || '',
      default: !!m.default,
      available: !!(hasKey && l && l.tools),
      contextLength: l?.contextLength ?? null,
      priceIn: l?.priceIn ?? null,
      priceOut: l?.priceOut ?? null,
      reasoning: !!l?.reasoning
    }
  })
  let notice = null
  if (wanted) {
    const m = models.find(x => x.id === wanted)
    if (!m || (byId && !byId.has(wanted))) notice = 'model_gone'
    else if (hasKey && byId && !m.available) notice = 'model_unavailable'
  }
  return { models, efforts: [...site.efforts], notice }
}

// The memory key as the store wants it: lowercase, trimmed; none for the
// user and instructions scopes.
export function memoryKeyArg(scope, key) {
  if (!MEMORY_SCOPES[scope]?.dir) return key === undefined || key === '' ? null : key
  return typeof key === 'string' ? key.trim().toLowerCase() : key
}
