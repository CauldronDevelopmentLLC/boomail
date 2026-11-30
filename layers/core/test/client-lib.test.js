import { describe, it, expect, vi } from 'vitest'
import { reactive, markRaw } from 'vue'
import { createApiClient } from '../lib/api-client.js'
import { createEventClient } from '../lib/events.js'
import { createT, guessLanguage, rememberLanguage } from '../lib/i18n.js'
import { createRegistry } from '../lib/registry.js'
import { createToast } from '../lib/toast.js'
import { applyTheme, onThemeChange, currentTheme } from '../lib/theme.js'
import { API_METHODS } from '#shared/plugins.js'
import { defaultPrefs } from '#shared/prefs/index.js'

const SESSION = { user: 'a@b.co', displayName: 'A', idleTimeout: 28800, prefs: { theme: 'system', language: 'en', timezone: 'UTC' } }
const TREE = { delimiter: '.', folders: [] }

function jsonResponse(status, body) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function client(handler, opts = {}) {
  const calls = []
  const fetch = vi.fn(async (url, init) => {
    calls.push({ url, init })
    return handler(url, init)
  })
  const onUnauthorized = vi.fn()
  const api = createApiClient({ baseURL: '/boomail/', fetch, onUnauthorized, XMLHttpRequest: null, ...opts })
  return { api, calls, fetch, onUnauthorized }
}

describe('api client', () => {
  it('has a method for every endpoint but SSE', () => {
    const { api } = client(() => jsonResponse(200, {}))
    for (const id of Object.keys(API_METHODS)) {
      const [mod, name] = id.split('.')
      expect(typeof api[mod][name], id).toBe('function')
    }
    expect(api.notify?.events).toBeUndefined()
  })

  it('sends X-Boomail, JSON and the base URL, and checks the response', async () => {
    const { api, calls } = client(() => jsonResponse(200, SESSION))
    expect(await api.auth.login({ email: 'A@B.co', password: 'pw' })).toEqual(SESSION)
    expect(calls[0].url).toBe('/boomail/api/auth/login')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers['x-boomail']).toBe('1')
    expect(calls[0].init.credentials).toBe('same-origin')
    expect(JSON.parse(calls[0].init.body)).toEqual({ email: 'A@B.co', password: 'pw' })
  })

  it('builds query strings and path params', async () => {
    const { api, calls } = client((url, init) => init.method === 'GET' ? jsonResponse(200, TREE) : new Response(null, { status: 204 }))
    await api.folders.list({ sizes: true })
    expect(calls[0].url).toBe('/boomail/api/folders?sizes=true')
    expect(await api.compose.removeUpload({ id: 'abc' })).toBeUndefined()
    expect(calls[1].url).toBe('/boomail/api/attachments/abc')
    expect(calls[1].init.method).toBe('DELETE')
  })

  it('url() builds links for img src and downloads', () => {
    const { api } = client(() => null)
    expect(api.url('mail.part', { folder: 'INBOX.Lists FSB', uid: 4, part: '2' }))
      .toBe('/boomail/api/message/part?folder=INBOX.Lists+FSB&uid=4&part=2')
    expect(api.url('notify.events')).toBe('/boomail/api/events')
    expect(() => api.url('nope.x')).toThrow()
  })

  it('checks the request before it goes out', async () => {
    const { api, fetch } = client(() => jsonResponse(200, SESSION))
    await expect(api.auth.login({ email: 'not an address', password: 'x' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'email' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects a response that does not match its schema', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { api } = client(() => jsonResponse(200, { user: 'x' }))
    await expect(api.session.get()).rejects.toMatchObject({ code: 'INTERNAL' })
    err.mockRestore()
  })

  it('turns an error body into a BoomailError', async () => {
    const { api } = client(() => jsonResponse(422, { error: { code: 'RECIPIENT_REFUSED', message: 'No such user', field: 'to' } }))
    await expect(api.prefs.get()).rejects.toMatchObject({ code: 'RECIPIENT_REFUSED', status: 422, field: 'to', message: 'No such user' })
  })

  it('maps a bare status to a code', async () => {
    const { api } = client(() => new Response('Bad gateway', { status: 502 }))
    await expect(api.prefs.get()).rejects.toMatchObject({ code: 'MAIL_SERVER' })
  })

  it('calls onUnauthorized on a 401, before it rejects', async () => {
    const order = []
    const { api, onUnauthorized } = client(() => jsonResponse(401, { error: { code: 'AUTH_REQUIRED', message: 'Please sign in.' } }))
    onUnauthorized.mockImplementation(async () => { order.push('redirect') })
    await api.prefs.get().catch(e => order.push(e.code))
    expect(order).toEqual(['redirect', 'AUTH_REQUIRED'])
    await expect(api.session.get({ noRedirect: true })).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('does not redirect on a failed login', async () => {
    const { api, onUnauthorized } = client(() => jsonResponse(401, { error: { code: 'AUTH_FAILED', message: 'Wrong address or password.' } }))
    await expect(api.auth.login({ email: 'a@b.co', password: 'x' })).rejects.toMatchObject({ code: 'AUTH_FAILED' })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('reports a network failure plainly and passes aborts through', async () => {
    const { api } = client(() => { throw new TypeError('Failed to fetch') })
    await expect(api.prefs.get()).rejects.toMatchObject({ code: 'INTERNAL', message: expect.stringContaining('Cannot reach') })
    const { api: api2 } = client(() => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) })
    await expect(api2.prefs.get({ signal: new AbortController().signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('returns text and bytes', async () => {
    const { api } = client(url => new Response(url.includes('source') ? 'Subject: x' : new Uint8Array([1, 2, 3]), { status: 200 }))
    expect(await api.mail.source({ folder: 'INBOX', uid: 1 })).toBe('Subject: x')
    const blob = await api.mail.part({ folder: 'INBOX', uid: 1, part: '2' })
    expect(blob.size).toBe(3)
  })

  it('uploads files as multipart with fetch', async () => {
    const out = [{ id: 'u1', name: 'a.txt', size: 2, type: 'text/plain' }]
    const { api, calls } = client(() => jsonResponse(200, { attachments: out }))
    const file = new File(['hi'], 'a.txt', { type: 'text/plain' })
    const r = await api.compose.upload([file])
    expect(calls[0].init.body).toBeInstanceOf(FormData)
    expect(calls[0].init.body.getAll('files')).toHaveLength(1)
    expect(calls[0].init.headers['x-boomail']).toBe('1')
    expect(r).toBeTruthy()
  })

  it('reports upload progress with XMLHttpRequest', async () => {
    const sent = []
    class FakeXHR {
      constructor() { this.upload = {}; this.headers = {} }
      open(method, url) { this.method = method; this.url = url }
      setRequestHeader(k, v) { this.headers[k] = v }
      send(body) {
        sent.push(this)
        this.body = body
        this.upload.onprogress({ loaded: 1, total: 2, lengthComputable: true })
        this.status = 200
        this.responseText = JSON.stringify({ attachments: [{ id: 'u1', name: 'a.txt', size: 2, type: 'text/plain' }] })
        this.onload()
      }
    }
    const { api } = client(() => null, { XMLHttpRequest: FakeXHR })
    const progress = vi.fn()
    const r = await api.compose.upload([new File(['hi'], 'a.txt')], { onProgress: progress })
    expect(progress).toHaveBeenCalledWith(1, 2)
    expect(sent[0].headers['x-boomail']).toBe('1')
    expect(sent[0].url).toBe('/boomail/api/attachments')
    expect(r.attachments[0].id).toBe('u1')
  })
})

class FakeES {
  static all = []
  constructor(url, opts) {
    this.url = url
    this.opts = opts
    this.readyState = 0
    this.handlers = {}
    FakeES.all.push(this)
  }
  addEventListener(name, fn) { (this.handlers[name] ||= []).push(fn) }
  fire(name, data) { for (const fn of this.handlers[name] || []) fn({ data: typeof data === 'string' ? data : JSON.stringify(data) }) }
  close() { this.closed = true; this.readyState = 2 }
}

describe('event client', () => {
  const make = (opts = {}) => {
    FakeES.all = []
    const timers = { setTimeout: vi.fn(() => 7), clearTimeout: vi.fn() }
    const onExpired = vi.fn()
    const log = vi.fn()
    const c = createEventClient({ url: '/boomail/api/events', EventSource: FakeES, onExpired, timers, log, ...opts })
    return { c, timers, onExpired, log }
  }

  it('delivers checked events to listeners', () => {
    const { c, log } = make()
    const fn = vi.fn()
    const off = c.state.on('folder', fn)
    c.start()
    const es = FakeES.all[0]
    expect(es.url).toBe('/boomail/api/events')
    es.onopen()
    expect(c.state.connected).toBe(true)
    es.fire('folder', { path: 'INBOX', total: 4, unseen: 1 })
    expect(fn).toHaveBeenCalledWith({ path: 'INBOX', total: 4, unseen: 1 })
    es.fire('folder', { path: 'INBOX' })
    es.fire('folder', 'not json')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledTimes(2)
    off()
    es.fire('folder', { path: 'INBOX', total: 5, unseen: 1 })
    expect(fn).toHaveBeenCalledTimes(1)
    expect(() => c.state.on('nope', () => {})).toThrow()
  })

  it('goes to login on a session expired event', () => {
    const { c, onExpired } = make()
    c.start()
    FakeES.all[0].fire('session', { state: 'expired' })
    expect(onExpired).toHaveBeenCalled()
  })

  it('tries again with a growing wait when the stream closes', async () => {
    const { c, timers } = make()
    c.start()
    const es = FakeES.all[0]
    es.readyState = 2
    es.onerror()
    expect(c.state.connected).toBe(false)
    await vi.waitFor(() => expect(timers.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 5000))
    timers.setTimeout.mock.calls[0][0]()
    expect(FakeES.all).toHaveLength(2)
    FakeES.all[1].readyState = 2
    FakeES.all[1].onerror()
    await vi.waitFor(() => expect(timers.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 10000))
    c.stop()
    expect(timers.clearTimeout).toHaveBeenCalled()
  })

  it('goes to login when the closed stream had no session (server restarted)', async () => {
    const checkSession = vi.fn(async () => false)
    const { c, timers, onExpired } = make({ checkSession })
    c.start()
    FakeES.all[0].readyState = 2
    FakeES.all[0].onerror()
    await vi.waitFor(() => expect(onExpired).toHaveBeenCalledTimes(1))
    expect(checkSession).toHaveBeenCalledTimes(1)
    expect(timers.setTimeout).not.toHaveBeenCalled()
    expect(c.running).toBe(false)
  })

  it('keeps trying when the session check cannot reach the server', async () => {
    const { c, timers, onExpired } = make({ checkSession: async () => { throw new Error('offline') } })
    c.start()
    FakeES.all[0].readyState = 2
    FakeES.all[0].onerror()
    await vi.waitFor(() => expect(timers.setTimeout).toHaveBeenCalledTimes(1))
    expect(onExpired).not.toHaveBeenCalled()
    c.stop()
  })

  it('leaves reconnects to the browser while connecting', () => {
    const { c, timers } = make()
    c.start()
    FakeES.all[0].readyState = 0
    FakeES.all[0].onerror()
    expect(timers.setTimeout).not.toHaveBeenCalled()
    c.stop()
    expect(FakeES.all[0].closed).toBe(true)
  })
})

describe('t()', () => {
  it('looks up keys, fills params and falls back to the key', () => {
    const t = createT()
    t.add('core', { hello: 'Hello {name}, {n} new', plain: 'Plain' })
    expect(t('core.hello', { name: 'Ann', n: 2 })).toBe('Hello Ann, 2 new')
    expect(t('core.plain')).toBe('Plain')
    expect(t('core.hello')).toBe('Hello {name}, {n} new')
    expect(t('mail.missing')).toBe('mail.missing')
    expect(t.has('core.plain')).toBe(true)
  })

  it('switches language, falls back to English, then the key', () => {
    const t = createT()
    t.add('core', { hello: 'Hello {name}', plain: 'Plain', only: 'Only' })
    t.add('core', { hello: 'Hallo {name}', plain: '' }, 'de')
    t.add('core', { hello: 'Nope' }, 'xx')
    expect(t.locale).toBe('en')
    t.locale = 'de'
    expect(t.locale).toBe('de')
    expect(t.tag).toBe('de')
    expect(t('core.hello', { name: 'Ann' })).toBe('Hallo Ann')
    expect(t('core.plain')).toBe('Plain')
    expect(t('core.only')).toBe('Only')
    expect(t('core.none')).toBe('core.none')
    t.locale = 'xx'
    expect(t.locale).toBe('en')
    expect(t.languages).toEqual(['en', 'de', 'it', 'ka', 'fi', 'zh'])
    expect(t.names.ka).toBe('ქართული')
  })

  it('guesses the login page language', () => {
    const store = v => ({ getItem: () => v, setItem() {} })
    expect(guessLanguage({ storage: store('it'), nav: { languages: ['de-DE'] } })).toBe('it')
    expect(guessLanguage({ storage: store(null), nav: { languages: ['fr-FR', 'de-AT'] } })).toBe('de')
    expect(guessLanguage({ storage: store('xx'), nav: { languages: ['fr'] } })).toBe('en')
    const broken = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
    expect(guessLanguage({ storage: broken, nav: { language: 'ka-GE' } })).toBe('ka')
    expect(() => rememberLanguage('de', broken)).not.toThrow()
  })
})

describe('registry', () => {
  it('checks entries, sorts by order and replaces by id', () => {
    const r = createRegistry()
    r.registerNav({ id: 'search', layer: 'search', label: 'search.nav', icon: 'search', to: '/search', order: 20 })
    r.registerNav({ id: 'mail', layer: 'mail', label: 'mail.nav', icon: 'folders', to: '/', order: 10 })
    r.registerNav({ id: 'search', layer: 'search', label: 'search.nav2', icon: 'search', to: '/search', order: 30 })
    expect(r.nav.map(x => x.id)).toEqual(['mail', 'search'])
    expect(r.nav[1].label).toBe('search.nav2')
    expect(() => r.registerNav({ id: 'Bad Id', layer: 'x', label: 'x', icon: 'x', to: '/' })).toThrow(/Bad nav entry/)
    const comp = { render() {} }
    r.registerOptionsPanel({ id: 'theme', layer: 'themes', label: 'themes.panel', icon: 'theme', component: comp })
    expect(r.optionsPanels[0].order).toBe(500)
    r.registerMessageAction({ id: 'print', layer: 'mail', label: 'mail.print', icon: 'print', run: () => {} })
    expect(r.messageActions).toHaveLength(1)
  })
})

describe('registry: list tools', () => {
  it('checks entries, keeps component names and sorts by order', () => {
    const r = createRegistry({ reactive, markRaw })
    r.registerListTool({ id: 'search-box', layer: 'search', component: 'SearchListTool', order: 20 })
    r.registerListTool({ id: 'filter', layer: 'filters', component: 'FiltersListTool', order: 10 })
    r.registerListTool({ id: 'later', layer: 'x', component: 'LaterTool' })
    expect(r.listTools.map(x => [x.id, x.component, x.order])).toEqual([
      ['filter', 'FiltersListTool', 10], ['search-box', 'SearchListTool', 20], ['later', 'LaterTool', 500]
    ])
    r.registerListTool({ id: 'filter', layer: 'filters', component: 'FiltersListTool2', order: 30 })
    expect(r.listTools.map(x => x.id)).toEqual(['search-box', 'filter', 'later'])
    expect(r.listTools[1].component).toBe('FiltersListTool2')
    expect(() => r.registerListTool({ id: 'x', layer: 'x', component: { render() {} } })).toThrow(/Bad listTool entry/)
    expect(() => r.registerListTool({ id: 'Bad Id', layer: 'x', component: 'X' })).toThrow(/Bad listTool entry/)
    expect(() => r.registerListTool({ id: 'y', layer: 'x', component: '' })).toThrow(/Bad listTool entry/)
    expect(r.listTools).toHaveLength(3)
  })
})

describe('toast', () => {
  it('queues, closes and runs actions', async () => {
    const toast = createToast({ max: 2 })
    const run = vi.fn()
    toast('One')
    const id = toast('Two', { kind: 'success', action: { label: 'Undo', icon: 'cancel', run } })
    toast('Three')
    expect(toast.items.map(x => x.message)).toEqual(['Two', 'Three'])
    await toast.run(id)
    expect(run).toHaveBeenCalled()
    expect(toast.items.map(x => x.message)).toEqual(['Three'])
    toast.clear()
    expect(toast.items).toHaveLength(0)
  })
})

describe('theme', () => {
  it('sets data-theme and tells listeners', () => {
    const el = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v } }
    const doc = { documentElement: el }
    const seen = []
    const off = onThemeChange(id => seen.push(id))
    applyTheme('boo2', doc)
    applyTheme('boo2', doc)
    applyTheme('', doc)
    expect(el.attrs['data-theme']).toBe('system')
    expect(seen.slice(-2)).toEqual(['boo2', 'system'])
    expect(currentTheme()).toBe('system')
    off()
    expect(defaultPrefs().display.theme).toBe('system')
  })
})
