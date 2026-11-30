// The provider seam of the Options › AI routes (key check and model list).
// Server only. The routes never pick a provider themselves; they ask
// optionsProvider() for one by name:
//
//   name = run-time config ai.provider ('' or 'fake') || site provider ('openrouter')
//   factory(config, site) -> Provider   (shared/ai-provider.js; only checkKey
//                                        and listModels are used here)
//
// A factory set with setProviderFactory(name, factory) wins; tests set a
// stub built from test/fixtures/ai/openrouter/. Otherwise B1's
// createAiProvider() builds it.

import { BoomailError } from '#shared/errors.js'
import { createAiProvider } from '../../server/lib/providers/provider.js'

const b1 = (config, site) => createAiProvider(config, { site })

const DEFAULTS = Object.freeze({ openrouter: b1, fake: b1 })

const factories = new Map()

export function setProviderFactory(name, factory) {
  if (typeof name !== 'string' || !name) throw new Error('setProviderFactory needs a name.')
  if (factory === null || factory === undefined) factories.delete(name)
  else if (typeof factory !== 'function') throw new Error('setProviderFactory needs a function.')
  else factories.set(name, factory)
}

export function clearProviderFactories() {
  factories.clear()
}

// config: useRuntimeConfig(event).ai; site: the checked ai.json.
export function providerName(config, site) {
  return config?.provider || site?.provider || 'openrouter'
}

export async function optionsProvider({ config = {}, site } = {}) {
  const name = providerName(config, site)
  const make = factories.get(name) || (Object.hasOwn(DEFAULTS, name) ? DEFAULTS[name] : null)
  if (!make) throw new BoomailError('AI_PROVIDER', `No AI provider "${name}" is set up on this server.`)
  const p = await make(config, site)
  if (!p || typeof p.checkKey !== 'function' || typeof p.listModels !== 'function') {
    throw new BoomailError('AI_PROVIDER', `The AI provider "${name}" cannot check keys or list models.`)
  }
  return p
}
