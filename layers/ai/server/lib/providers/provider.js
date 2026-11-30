// The Provider interface (shared/ai-provider.js) and the factory that picks
// one from the run-time config (layers/ai/nuxt.config.js):
//
//   config.provider    '' -> the site's provider (ai.json, 'openrouter');
//                      'fake' -> the scripted fake (dev, e2e and tests only)
//   config.fakeScripts the fake's scripts directory
//   config.fakeScript  the script a chat plays when it names none
//   config.openrouterUrl
//
// A second adapter (any OpenAI-compatible base URL) is one more file here
// and one more case in createAiProvider().

import { PROVIDER } from '#shared/ai-provider.js'
import { BoomailError } from '#shared/errors.js'
import { createOpenRouterProvider, OPENROUTER_URL } from './openrouter.js'
import { createAiFakeProvider } from './fake.js'

// Throws when p lacks a method of the interface. Returns p.
export function checkAiProvider(p) {
  const missing = PROVIDER.filter(k => (k === 'id' ? typeof p?.id !== 'string' || !p.id : typeof p?.[k] !== 'function'))
  if (missing.length) throw new Error(`Not a provider: missing ${missing.join(', ')}.`)
  return p
}

export function aiProviderName(config, site) {
  return config?.provider || site?.provider || 'openrouter'
}

// options (fake only): script (a name or object; default config.fakeScript),
// uidValidity (async folder -> number). fetch (openrouter only, for tests).
export function createAiProvider(config = {}, { site, script, uidValidity, fetch } = {}) {
  const name = aiProviderName(config, site)
  if (name === 'fake') {
    return checkAiProvider(createAiFakeProvider({
      script: script || config.fakeScript || 'answer-with-citation',
      dir: config.fakeScripts || 'test/fixtures/ai/providers',
      uidValidity
    }))
  }
  if (name === 'openrouter') {
    return checkAiProvider(createOpenRouterProvider({
      baseUrl: config.openrouterUrl || OPENROUTER_URL,
      dataCollection: site?.dataCollection || 'deny',
      ...(fetch ? { fetch } : {})
    }))
  }
  throw new BoomailError('AI_PROVIDER', `No AI provider "${name}" is set up on this server.`)
}

// A provider with the key bound, as tools get it in ctx.provider:
// chat({ model?, effort?, messages, tools?, signal? }) and listModels().
// defaults: { model, effort, signal }. onUsage(chunk, model), when given,
// sees every usage chunk.
export function bindAiProvider(provider, key, defaults = {}, onUsage) {
  return {
    id: provider.id,
    listModels: opts => provider.listModels(key, opts),
    async * chat({ model, effort, messages, tools, signal } = {}) {
      const m = model || defaults.model
      const sig = signal && defaults.signal && signal !== defaults.signal ? AbortSignal.any([signal, defaults.signal]) : (signal || defaults.signal)
      for await (const c of provider.chat({ key, model: m, effort: effort || defaults.effort, messages, tools, signal: sig })) {
        if (c?.type === 'usage' && onUsage) onUsage(c, m)
        yield c
      }
    }
  }
}
