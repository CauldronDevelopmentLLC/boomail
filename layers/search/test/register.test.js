import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { registerSearch, historyWho } from '../lib/register.js'
import messages from '../messages.js'

describe('registerSearch', () => {
  it('adds the list toolbar box and the text, and no top bar item', () => {
    const stubs = createPluginStubs({ reactive })
    registerSearch(stubs.globals)
    expect(stubs.$registry.listTools).toEqual([{ id: 'search', layer: 'search', component: 'SearchBox', order: 100 }])
    expect(stubs.$registry.nav).toEqual([])
    expect(stubs.$t('search.advanced')).toBe(messages.advanced)
    expect(stubs.$t('search.range', { first: 1, last: 50, total: 80 })).toBe('1–50 of 80')
  })

  it('adds History to the reader toolbar: the sender, or the recipient in Sent', async () => {
    const stubs = createPluginStubs({ reactive })
    registerSearch(stubs.globals)
    const [a] = stubs.$registry.messageActions
    expect([a.id, a.icon, stubs.$t(a.label)]).toEqual(['history', 'history', 'History'])
    const folders = [
      { path: 'INBOX', parent: null, role: 'inbox' },
      { path: 'INBOX.Sent', parent: 'INBOX', role: 'sent' },
      { path: 'INBOX.Sent.2025', parent: 'INBOX.Sent', role: null }
    ]
    const message = { from: [{ name: 'Me', address: 'me@example.org' }], to: [{ name: '', address: 'ann@example.com' }] }
    const pushed = []
    const ctx = folder => ({ folder, uid: 1, folders, message: { ...message, from: folder === 'INBOX' ? [{ name: 'Bo', address: 'bo@example.com' }] : message.from }, $router: { push: p => pushed.push(p) } })
    expect(historyWho(ctx('INBOX'))).toBe('bo@example.com')
    expect(historyWho(ctx('INBOX.Sent.2025'))).toBe('ann@example.com')
    await a.run(ctx('INBOX'))
    expect(pushed).toEqual(['/with?who=bo%40example.com'])
    expect(a.visible({ folder: 'INBOX', uid: 1, folders, message: null })).toBe(false)
    expect(a.visible({ folder: 'INBOX', uid: 1, folders, message: { from: [], to: [] } })).toBe(false)
  })
})
