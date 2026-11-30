// The Options provider seam: the lookup by name and B1's default factory.
import { describe, it, expect, afterEach } from 'vitest'
import { siteDefaults } from '#shared/ai-site.js'
import { optionsProvider, providerName, setProviderFactory, clearProviderFactories } from '../../lib/options/provider.js'
import { stubProvider } from './provider-stub.js'

afterEach(() => {
  clearProviderFactories()
})

describe('provider seam', () => {
  it('picks the run-time provider first, then the site provider', () => {
    expect(providerName({ provider: 'fake' }, { provider: 'openrouter' })).toBe('fake')
    expect(providerName({ provider: '' }, { provider: 'openrouter' })).toBe('openrouter')
    expect(providerName({}, {})).toBe('openrouter')
  })

  it('a factory set for a name wins, and gets the run-time config and the site', async () => {
    const seen = []
    const p = stubProvider()
    const site = siteDefaults()
    setProviderFactory('fake', (config, s) => { seen.push([config, s]); return p })
    expect(await optionsProvider({ config: { provider: 'fake', fakeScript: 'x' }, site })).toBe(p)
    expect(seen).toEqual([[{ provider: 'fake', fakeScript: 'x' }, site]])
  })

  it('defaults to the layer providers (here the scripted fake)', async () => {
    const config = { provider: 'fake', fakeScripts: 'test/fixtures/ai/providers', fakeScript: 'answer-with-citation' }
    const p = await optionsProvider({ config, site: siteDefaults() })
    expect(p.id).toBe('fake')
    expect((await p.checkKey('sk-test-12345678')).ok).toBe(true)
    expect((await p.listModels('sk-test-12345678')).map(m => m.id)).toContain('meta/muse-ember')
  })

  it('answers AI_PROVIDER for an unknown provider or one that cannot check keys', async () => {
    await expect(optionsProvider({ config: { provider: 'nope' }, site: siteDefaults() })).rejects.toMatchObject({ code: 'AI_PROVIDER' })
    setProviderFactory('openrouter', () => ({ chat() {} }))
    await expect(optionsProvider({ site: siteDefaults() })).rejects.toMatchObject({ code: 'AI_PROVIDER' })
  })
})
