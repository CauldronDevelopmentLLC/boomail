import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { registerFolders } from '../lib/register.js'
import FoldersPanel from '../components/FoldersPanel.vue'
import messages from '../lib/messages.js'

describe('registerFolders', () => {
  it('adds the Folders section of Options and the layer text, and no top bar item', () => {
    const stubs = createPluginStubs({ reactive })
    registerFolders(stubs)
    expect(stubs.$registry.nav).toEqual([])
    expect(stubs.$registry.optionsPanels).toHaveLength(1)
    expect(stubs.$registry.optionsPanels[0]).toMatchObject({ id: 'folders', layer: 'folders', label: 'folders.panel', icon: 'folders', order: 350 })
    expect(stubs.$registry.optionsPanels[0].component.name).toBe(FoldersPanel.name)
    expect(stubs.$t('folders.panel')).toBe('Folders')
    expect(stubs.$t('folders.created', { name: 'INBOX.Work' })).toBe('Created INBOX.Work.')
  })

  it('has short text for every key', () => {
    for (const [k, v] of Object.entries(messages)) {
      expect(typeof v, k).toBe('string')
      expect(v.length, k).toBeLessThan(120)
    }
  })
})
