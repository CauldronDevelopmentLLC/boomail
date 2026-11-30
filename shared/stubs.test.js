import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import { createPluginStubs, API_METHODS, STREAM_METHODS, PLUGINS, apiError } from './plugins.js'
import { createServerStubs, stubAdapter, makeDefineApiRoute, makeDefineStreamRoute, createToolContext, HELPERS } from './server-helpers.js'
import { MAIL_STORE } from './adapters.js'
import { byId } from './api/index.js'

const page = { folder: 'INBOX', uidValidity: 1, total: 0, page: 1, size: 50, threaded: false, messages: [] }

describe('plugin stubs', () => {
  it('have a method for every endpoint except the SSE stream', () => {
    const st = createPluginStubs()
    for (const id of Object.keys(API_METHODS)) {
      const [mod, name] = id.split('.')
      expect(st.$api[mod][name], id).toBeTypeOf('function')
    }
    expect(st.$api.notify).toEqual({})
    for (const id of Object.keys(STREAM_METHODS)) expect(st.$api.ai[id.split('.')[1]], id).toBeTypeOf('function')
    for (const p of PLUGINS) expect(st.globals[p], p).toBeTruthy()
  })
  it('play a recorded chat stream and check each event', async () => {
    const recorded = [{ event: 'text', data: { delta: 'Hi' } }, { event: 'stopped', data: { reason: 'user' } }]
    const st = createPluginStubs({ api: { 'ai.chat': () => recorded } })
    const got = []
    await st.$api.ai.chat({ chatId: 'c1', text: 'Hi' }, { onEvent: (name, data) => got.push([name, data]) })
    expect(got).toEqual([['text', { delta: 'Hi' }], ['stopped', { reason: 'user' }]])
    expect(st.calls[0].id).toBe('ai.chat')
    await expect(st.$api.ai.chat({ chatId: '' })).rejects.toThrow(/body/)
    const bad = createPluginStubs({ api: { 'ai.chat': (body, { emit }) => emit('stopped', { reason: 'bored' }) } })
    await expect(bad.$api.ai.chat({ chatId: 'c1', text: 'x' })).rejects.toThrow(/stopped event/)
    const ac = new AbortController()
    ac.abort()
    await expect(st.$api.ai.chat({ chatId: 'c1', text: 'x' }, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(createPluginStubs().$api.ai.chat({ chatId: 'c1', text: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
  it('register the aside and give the page context', async () => {
    const st = createPluginStubs({ reactive, ai: { site: true, enabled: true } })
    expect(st.$session.ai).toEqual({ site: true, enabled: true })
    const state = reactive({ on: false })
    st.$registry.registerAside({ id: 'assistant', layer: 'ai', component: {}, label: 'ai.pane', icon: 'assistant', iconOff: 'assistantOff', enabled: () => state.on })
    expect(st.$registry.asides).toHaveLength(1)
    expect(st.$registry.aside).toBe(null)
    state.on = true
    expect(st.$registry.aside.id).toBe('assistant')
    st.$pageContext.set('mail:list', { view: 'list', folder: 'INBOX' })
    expect(st.$pageContext.snapshot()).toMatchObject({ view: 'list', folder: 'INBOX', selection: [] })
  })
  it('check requests and responses', async () => {
    const st = createPluginStubs({ api: { 'mail.list': () => page } })
    expect(await st.$api.mail.list({ folder: 'INBOX' })).toEqual(page)
    expect(st.calls[0].id).toBe('mail.list')
    await expect(st.$api.mail.list({})).rejects.toThrow(/query/)
    await expect(st.$api.folders.list()).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const bad = createPluginStubs({ api: { 'mail.list': () => ({ ...page, total: -1 }) } })
    await expect(bad.$api.mail.list({ folder: 'INBOX' })).rejects.toThrow(/response/)
  })
  it('pass errors from stubs', async () => {
    const st = createPluginStubs({ api: { 'auth.login': () => { throw apiError('AUTH_FAILED') } } })
    await expect(st.$api.auth.login({ email: 'a@b.co', password: 'x' })).rejects.toMatchObject({ code: 'AUTH_FAILED', status: 401 })
  })
  it('keep prefs, events, registry, messages and toasts', async () => {
    const st = createPluginStubs({ reactive, messages: { 'mail.moved': 'Moved {n} messages' } })
    expect(st.$prefs.get('compose').requestMdn).toBe(false)
    await st.$prefs.set('notify', { browser: false })
    expect(st.$prefs.get('notify').browser).toBe(false)
    await expect(st.$prefs.set('notify', { sound: true })).rejects.toThrow()
    const got = []
    const off = st.$events.on('folder', d => got.push(d))
    st.emit('folder', { path: 'INBOX', total: 2, unseen: 1 })
    off()
    st.emit('folder', { path: 'INBOX', total: 3, unseen: 1 })
    expect(got).toEqual([{ path: 'INBOX', total: 2, unseen: 1 }])
    expect(() => st.emit('folder', {})).toThrow()
    st.$registry.registerNav({ id: 'b', layer: 'search', label: 'b', icon: 'search', to: '/search', order: 2 })
    st.$registry.registerNav({ id: 'a', layer: 'folders', label: 'a', icon: 'folders', to: '/folders', order: 1 })
    expect(st.$registry.nav.map(x => x.id)).toEqual(['a', 'b'])
    expect(() => st.$registry.registerNav({ id: 'x' })).toThrow()
    expect(st.$t('mail.moved', { n: 3 })).toBe('Moved 3 messages')
    expect(st.$t('mail.missing')).toBe('mail.missing')
    st.$t.add('search', { go: 'Search' })
    expect(st.$t('search.go')).toBe('Search')
    st.$toast('Saved', { kind: 'success' })
    expect(st.toasts).toEqual([{ message: 'Saved', kind: 'success' }])
  })
})

describe('server stubs', () => {
  it('check adapter stub results', async () => {
    const a = stubAdapter(MAIL_STORE, { status: async () => ({ total: 1, unseen: 0, uidValidity: 1, uidNext: 2 }), listFolders: async () => ({}) })
    expect(await a.status('INBOX')).toMatchObject({ total: 1 })
    await expect(a.listFolders({})).rejects.toThrow(/bad value/)
    await expect(a.search('INBOX', {})).rejects.toThrow(/not stubbed/)
    expect(await a.close()).toBeUndefined()
  })
  it('give session, prefs and uploads', async () => {
    const st = createServerStubs({ user: 'joe@example.com' })
    const ev = { context: {} }
    expect(st.useSession(ev).user).toBe('joe@example.com')
    expect(() => st.useSession({ context: { session: null } })).toThrow(/sign in/)
    const p = st.usePrefs(ev, 'compose')
    expect(p.get().citationStyle).toBe('date_time_author')
    await expect(p.set({ citationStyle: 'nope' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'citationStyle' })
    const u = st.useUploads(ev)
    const meta = u.add({ name: 'a.txt', type: 'text/plain', data: new Uint8Array(3) })
    expect(meta).toEqual({ id: 'u1', name: 'a.txt', size: 3, type: 'text/plain' })
    expect(u.list()).toEqual([meta])
    u.remove('u1')
    expect(() => u.get('u1')).toThrow()
  })
  it('defineApiRoute checks CSRF, input and output', async () => {
    const status = []
    const io = {
      getQuery: e => e.query, readBody: async e => e.body, getRouterParams: e => e.params,
      getHeader: (e, n) => e.headers[n], setResponseStatus: (e, c) => status.push(c),
      useSession: () => ({ id: 's', user: 'a@b.co', createdAt: 0, lastSeen: 0 })
    }
    const define = makeDefineApiRoute(io)
    const h = define(byId['mail.actions'], async ({ body }) => ({ count: body.uids.length, next: null, previous: null }))
    const body = { folder: 'INBOX', uids: [1, 2], action: 'seen' }
    expect(await h({ headers: {}, body })).toEqual({ error: { code: 'CSRF', message: 'Missing X-Boomail header.' } })
    expect(await h({ headers: { 'x-boomail': '1' }, body })).toEqual({ count: 2, next: null, previous: null })
    const bad = await h({ headers: { 'x-boomail': '1' }, body: { ...body, action: 'zap' } })
    expect(bad.error).toMatchObject({ code: 'BAD_REQUEST', field: 'action' })
    const wrong = define(byId['mail.actions'], async () => ({ count: -1 }))
    expect((await wrong({ headers: { 'x-boomail': '1' }, body })).error.code).toBe('INTERNAL')
    const none = define(byId['auth.logout'], async () => {})
    expect(await none({ headers: { 'x-boomail': '1' } })).toBe(null)
    expect(status).toEqual([403, 400, 500, 204])
  })
})

describe('phase 4 server stubs', () => {
  it('list the new helpers', () => {
    expect(HELPERS).toEqual(expect.arrayContaining(['defineStreamRoute', 'useAiStore', 'onSessionEnd']))
  })
  it('keep an AI store per user with core\'s checks', async () => {
    const st = createServerStubs()
    const ai = st.useAiStore({ context: {} })
    expect(await ai.getKey()).toBe(null)
    expect(await ai.keyInfo()).toEqual({ set: false, last4: null, updatedAt: null })
    const info = await ai.setKey('sk-or-v1-secret9876')
    expect(info).toMatchObject({ set: true, last4: '9876' })
    expect(JSON.stringify(info)).not.toContain('secret')
    expect(await ai.getKey()).toBe('sk-or-v1-secret9876')
    await expect(ai.setKey('short')).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'key' })
    await ai.removeKey()
    expect((await ai.keyInfo()).set).toBe(false)

    expect(await ai.read('user')).toEqual({ scope: 'user', key: null, text: '', size: 0, max: 32768, updatedAt: null })
    await ai.write('address', 'ann@example.com', 'Ann prefers German.')
    await ai.write('domain', 'example.com', 'A client.')
    await expect(ai.write('address', 'Ann@example.com', 'x')).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'key' })
    await expect(ai.write('instructions', undefined, 'x'.repeat(8193))).rejects.toMatchObject({ code: 'TOO_LARGE' })
    expect((await ai.read('address', 'ann@example.com')).text).toBe('Ann prefers German.')
    expect((await ai.list()).map(f => [f.scope, f.key])).toEqual([['user', null], ['instructions', null], ['address', 'ann@example.com'], ['domain', 'example.com']])
    await ai.write('address', 'ann@example.com', '')
    expect((await ai.list()).map(f => f.scope)).toEqual(['user', 'instructions', 'domain'])

    await ai.appendUsage({ model: 'meta/muse-ember', promptTokens: 1, completionTokens: 2, cost: null })
    await ai.appendUsage({ time: '2026-10-01T00:00:00Z', model: 'meta/muse-ember', promptTokens: 1, completionTokens: 2, cost: 0.1 })
    await expect(ai.appendUsage({ model: 'x' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(await ai.readUsage('2026-10')).toHaveLength(1)
    await expect(ai.readUsage('2026-13')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(() => st.useAiStore({ context: { session: null } })).toThrow(/sign in/)
  })
  it('useAiSite: site from the site option, enabled with prefs on and a key', () => {
    const ev = { context: {} }
    const off = createServerStubs({ site: { enabled: false } })
    expect(off.useAiSite(ev)).toMatchObject({ site: false, enabled: false, value: { enabled: false } })
    const noKey = createServerStubs({ prefs: { ai: { enabled: true } } })
    expect(noKey.useAiSite(ev)).toMatchObject({ site: true, enabled: false })
    const on = createServerStubs({ prefs: { ai: { enabled: true } }, ai: { key: 'sk-or-v1-abcdefgh' } })
    expect(on.useAiSite(ev)).toMatchObject({ site: true, enabled: true })
    expect(on.useAiSite(ev).value.models.length).toBeGreaterThan(0)
  })
  it('build a tool ctx with a read-only mail store and checked emits', async () => {
    const { ctx, events, abort } = createToolContext({
      mailStore: { status: async () => ({ total: 1, unseen: 0, uidValidity: 1, uidNext: 2 }) },
      ai: { files: { 'memory.md': 'Notes.' } },
      chat: { effort: 'high' }
    })
    expect(Object.keys(ctx).sort()).toEqual(['aiStore', 'callId', 'chat', 'emit', 'mailStore', 'prefs', 'provider', 'session', 'signal', 'site'])
    expect(ctx.chat.jobs).toBeInstanceOf(Map)
    expect(await ctx.mailStore.status('INBOX')).toMatchObject({ total: 1 })
    expect(ctx.mailStore.moveMessages).toBeUndefined()
    expect((await ctx.aiStore.read('user')).text).toBe('Notes.')
    expect(ctx.chat).toEqual({ id: 'test-chat', model: 'meta/muse-ember', effort: 'high', jobs: new Map() })
    expect(ctx.prefs('ai').enabled).toBe(false)
    ctx.emit('memory', { scope: 'user', key: null, op: 'append', section: 'Writing style' })
    expect(events).toEqual([{ event: 'memory', data: { scope: 'user', key: null, op: 'append', section: 'Writing style' } }])
    expect(() => ctx.emit('memory', {})).toThrow()
    expect(() => ctx.emit('nope', {})).toThrow()
    expect(() => ctx.provider.chat()).toThrow(/not stubbed/)
    abort('user')
    expect(ctx.signal.reason).toBe('user')
  })
  it('defineStreamRoute refuses plain endpoints and checks requests', async () => {
    const status = []
    const io = {
      getQuery: () => ({}), readBody: async e => e.body, getRouterParams: () => ({}),
      getHeader: (e, n) => e.headers[n], setResponseStatus: (e, c) => status.push(c), setResponseHeaders: () => {},
      useSession: () => ({ id: 's', user: 'a@b.co', createdAt: 0, lastSeen: 0 })
    }
    const define = makeDefineStreamRoute(io)
    expect(() => define(byId['mail.list'], () => {})).toThrow(/streaming endpoint/)
    expect(() => define(byId['notify.events'], () => {})).toThrow(/streaming endpoint/)
    const h = define(byId['ai.chat'], async ({ emit }) => { emit('stopped', { reason: 'user' }) })
    expect(await h({ headers: {}, body: { chatId: 'c' } })).toEqual({ error: { code: 'CSRF', message: 'Missing X-Boomail header.' } })
    const stream = await h({ headers: { 'x-boomail': '1' }, body: { chatId: 'c', text: 'x' } })
    expect(stream).toBeInstanceOf(ReadableStream)
    expect(await new Response(stream).text()).toBe('event: stopped\ndata: {"reason":"user"}\n\n')
    expect(status).toEqual([403])
  })
})
