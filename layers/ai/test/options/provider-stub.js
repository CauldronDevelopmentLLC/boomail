// A provider stub for the Options › AI tests, built from the recorded
// OpenRouter answers in test/fixtures/ai/openrouter/. checkKey accepts
// GOOD_KEY only; listModels answers the five recorded models.
import modelsJson from '#test/fixtures/ai/openrouter/models.json'
import keyJson from '#test/fixtures/ai/openrouter/key.json'
import { BoomailError } from '#shared/errors.js'

export const GOOD_KEY = 'sk-or-v1-0123456789abcdef0123456789abcd'
export const BAD_KEY = 'sk-or-v1-refused-refused-refused-zzzz'

const perMillion = v => (v === undefined || v === null ? null : Math.round(Number(v) * 1e6 * 1e6) / 1e6)

export const LIVE_MODELS = modelsJson.data.map(m => ({
  id: m.id,
  name: m.name,
  contextLength: m.context_length ?? null,
  priceIn: perMillion(m.pricing?.prompt),
  priceOut: perMillion(m.pricing?.completion),
  tools: m.supported_parameters.includes('tools'),
  reasoning: m.supported_parameters.includes('reasoning')
}))

// opts: models (list to answer), fail ('check' | 'list' | 'both'): throw AI_PROVIDER.
export function stubProvider({ models = LIVE_MODELS, fail } = {}) {
  const calls = []
  return {
    calls,
    id: 'openrouter',
    async checkKey(key) {
      calls.push(['checkKey', key === GOOD_KEY ? 'good' : 'other'])
      if (fail === 'check' || fail === 'both') throw new BoomailError('AI_PROVIDER', 'OpenRouter is down.')
      if (key !== GOOD_KEY) return { ok: false }
      const d = keyJson.data
      return { ok: true, label: d.label, limit: d.limit, usage: d.usage }
    },
    async listModels(key) {
      calls.push(['listModels', key ? 'key' : 'none'])
      if (fail === 'list' || fail === 'both') throw new BoomailError('AI_PROVIDER', 'OpenRouter is down.')
      return models.map(m => ({ ...m }))
    },
    chat() { throw new Error('chat is not used by Options.') }
  }
}
