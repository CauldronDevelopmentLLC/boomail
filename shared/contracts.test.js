import * as identitiesPrefs from './prefs/identities.js'
// Checks that the shared contracts are complete and consistent.
import { describe, it, expect, vi } from 'vitest'
import * as s from './schema.js'
import { ENDPOINTS, byId, routeFile } from './api/index.js'
import { errorBody } from './api/common.js'
import { ERRORS, ERROR_CODES, BoomailError, isBoomailError } from './errors.js'
import { prefs, defaultPrefs, normalizeLogin, userDir, prefsPath, SECTIONS } from './prefs/index.js'
import { EVENTS, formatEvent, checkEvent, PING_FRAME } from './events.js'
import { PAGES, href } from './routes.js'
import { REGISTRIES } from './registries.js'
import { THEME_TOKENS, NEUTRAL_TOKENS, theme, cssVar } from './theme-tokens.js'
import { WIDGETS, WIDGETS_ALL, WIDGET_NAMES, WIDGET_NAMES_ALL, KIT_PENDING, ACTION_ICONS, OBJECT_ICONS, ICON_NAMES, ICON_NAMES_ALL, kebab } from './kit-api.js'
import { MAIL_STORE, SUBMITTER, SIEVE_STORE, mailStoreSuite, submitterSuite, sieveStoreSuite, testMessage } from './adapters.js'

// Every endpoint in plan #spec-endpoints.
const PLAN_ENDPOINTS = [
  'POST /api/auth/login', 'POST /api/auth/logout', 'GET /api/session', 'GET /api/folders', 'POST /api/folders',
  'PATCH /api/folders', 'DELETE /api/folders', 'GET /api/messages', 'GET /api/message', 'GET /api/message/source',
  'GET /api/message/part', 'POST /api/messages/actions', 'POST /api/messages/export', 'GET /api/search', 'GET /api/search/all', 'GET /api/search/with', 'GET /api/filters/safe', 'PUT /api/filters/safe', 'GET /api/compose/init',
  'POST /api/attachments', 'DELETE /api/attachments/:id', 'PUT /api/drafts/:id', 'POST /api/send', 'POST /api/mdn',
  'GET /api/prefs', 'PUT /api/prefs', 'GET /api/filters', 'PUT /api/filters', 'POST /api/password', 'GET /api/events', 'GET /api/themes', 'DELETE /api/drafts/:id',
  // phase 4, plan #ai architecture
  'POST /api/ai/chat', 'POST /api/ai/chat/:id/stop', 'DELETE /api/ai/chat/:id', 'POST /api/ai/compact',
  'GET /api/ai/chats', 'GET /api/ai/chat/:id', 'DELETE /api/ai/chats', 'GET /api/ai/chat/:id/step/:step',
  'GET /api/ai/key', 'PUT /api/ai/key', 'DELETE /api/ai/key', 'GET /api/ai/models',
  'GET /api/ai/memory', 'PUT /api/ai/memory', 'GET /api/ai/memory/list', 'GET /api/ai/usage'
]
const LAYERS = ['kit', 'core', 'themes', 'mail', 'compose', 'folders', 'search', 'filters', 'notify', 'options', 'password', 'ai']

describe('api endpoints', () => {
  it('cover every endpoint in the plan, once', () => {
    const got = ENDPOINTS.map(e => `${e.method} ${e.path}`)
    expect([...got].sort()).toEqual([...PLAN_ENDPOINTS].sort())
    expect(new Set(ENDPOINTS.map(e => e.id)).size).toBe(ENDPOINTS.length)
  })
  it('are well formed', () => {
    for (const e of ENDPOINTS) {
      expect(LAYERS, e.id).toContain(e.layer)
      expect(['json', 'none', 'text', 'bytes', 'sse'], e.id).toContain(e.responseType)
      if (e.responseType === 'json') expect(e.response?.run, e.id).toBeTypeOf('function')
      if (e.events) {
        expect(e.responseType, e.id).toBe('sse')
        for (const [name, sc] of Object.entries(e.events)) expect(sc.run, `${e.id} ${name}`).toBeTypeOf('function')
      }
      if (e.bodyType === 'json') expect(e.method, e.id).not.toBe('GET')
      if (e.path.includes(':')) expect(e.params?.kind, e.id).toBe('object')
      if (e.query) expect(e.query.kind, e.id).toBe('object')
      expect(e.doc.length, e.id).toBeGreaterThan(10)
      expect(e.changesState).toBe(e.method !== 'GET')
    }
  })
  it('map to Nuxt route files', () => {
    expect(routeFile(byId['compose.removeUpload'])).toBe('server/api/attachments/[id].delete.js')
    expect(routeFile(byId['mail.list'])).toBe('server/api/messages.get.js')
    expect(routeFile(byId['ai.chat'])).toBe('server/api/ai/chat.post.js')
    expect(routeFile(byId['ai.stop'])).toBe('server/api/ai/chat/[id]/stop.post.js')
    expect(routeFile(byId['ai.remove'])).toBe('server/api/ai/chat/[id].delete.js')
    expect(routeFile(byId['ai.listMemory'])).toBe('server/api/ai/memory/list.get.js')
  })
  it('accept typical requests', () => {
    expect(s.check(byId['mail.list'].query, { folder: 'INBOX', page: '2', size: '200', thread: '1' }).value)
      .toEqual({ folder: 'INBOX', sort: 'date', dir: 'desc', page: 2, size: 200, thread: true, q: '' })
    expect(s.check(byId['auth.login'].body, { email: 'Jo@example.com', password: 'x' }).ok).toBe(true)
    // A bare user name is allowed; the server adds the site's domain.
    expect(s.check(byId['auth.login'].body, { email: 'jo', password: 'x' }).ok).toBe(true)
    for (const bad of ['', 'j o', 'jo\n', 'jo\x00', 'x'.repeat(255)]) {
      expect(s.check(byId['auth.login'].body, { email: bad, password: 'x' }).ok, JSON.stringify(bad)).toBe(false)
    }
    expect(s.check(byId['mail.actions'].body, { folder: 'INBOX', uids: [1, 2], action: 'move', target: 'INBOX.Lists.FSB' }).ok).toBe(true)
    expect(s.check(byId['mail.actions'].body, { folder: 'INBOX', uids: [], action: 'seen' }).ok).toBe(false)
    expect(s.check(byId['filters.put'].body, { rules: [{ field: 'tocc', value: 'fsb@fsb.example', folder: 'INBOX.Lists.FSB' }] }).ok).toBe(true)
    expect(s.check(byId['search.search'].query, { folder: 'INBOX', q: 'x', where: 'body' }).ok).toBe(true)
  })
  it('error body matches every code', () => {
    for (const code of ERROR_CODES) {
      const e = new BoomailError(code, 'Text.', { field: 'to' })
      expect(s.check(errorBody, e.toBody()).ok).toBe(true)
      expect(e.status).toBe(ERRORS[code])
      expect(isBoomailError(e)).toBe(true)
    }
    expect(() => new BoomailError('NOPE')).toThrow()
  })
})

describe('prefs', () => {
  const planExample = {
    version: 1,
    identities: {
      addresses: [
        { email: 'jo@labs.example', name: 'Jo Example', signature: '…', replyTo: '', default: true },
        { email: '*@jo.example.com', name: 'Jo' }
      ]
    },
    signature: { sigFirst: false },
    display: {
      timezone: 'America/Los_Angeles', language: 'en', dateFormat: 'locale', hour24: true,
      pageSize: 200, theme: 'dompie'
    },
    list: { columns: ['flags', 'from', 'date', 'subject', 'size'], sort: { field: 'date', dir: 'desc' }, threadFolders: ['INBOX'] },
    folders: { collapsed: ['Lists'], unseenNotify: 'all', unseenType: 'unseen' },
    compose: { citationStyle: 'date_time_author', includeSelfReplyAll: false, requestMdn: false },
    notify: { browser: true },
    layout: { foldersWidth: 190 }
  }
  it('accept the example from the plan', () => {
    const r = s.check(prefs, planExample)
    expect(r.errors).toEqual([])
    expect(r.value.identities.addresses[1].default).toBe(false)
  })
  it('fill defaults for an empty or partial file', () => {
    expect(s.check(prefs, {}).value).toEqual(defaultPrefs())
    expect(s.check(prefs, { display: { theme: 'boo2' } }).value.display.pageSize).toBe(50)
  })
  it('have no highlight or sound section', () => {
    expect(Object.keys(SECTIONS)).not.toContain('highlight')
    expect(JSON.stringify(defaultPrefs())).not.toMatch(/sound/i)
    expect(s.check(prefs, { highlight: [] }).ok).toBe(false)
    expect(s.check(prefs, { notify: { sound: 'x' } }).ok).toBe(false)
  })
  it('reject bad identities', () => {
    const bad = s.check(prefs, { identities: { addresses: [{ email: 'not-an-address' }] } })
    expect(bad.errors[0].path).toBe('identities.addresses[0].email')
    expect(s.check(prefs, { identities: { addresses: [{ email: 'a@b.co', replyTo: 'nope' }] } }).ok).toBe(false)
  })
  it('migrate the old identities array: each address keeps its name and signature', () => {
    const old = [
      { name: 'Other', email: 'b@b.co', signature: 'x' },
      { name: 'Jo', email: 'a@b.co', replyTo: 'r@b.co', signature: 'sig', default: true },
      { name: 'No address' }
    ]
    const m = identitiesPrefs.migrate(old)
    expect(m).toEqual({
      addresses: [
        { email: 'b@b.co', name: 'Other', signature: 'x', replyTo: '', default: false },
        { email: 'a@b.co', name: 'Jo', signature: 'sig', replyTo: 'r@b.co', default: true }
      ]
    })
    expect(s.check(identitiesPrefs.schema, m).ok).toBe(true)
    expect(identitiesPrefs.expand(old)[1]).toEqual({ name: 'Jo', email: 'a@b.co', replyTo: 'r@b.co', signature: 'sig', default: true })
    expect(identitiesPrefs.expand(m)).toEqual(identitiesPrefs.expand(old))
    expect(identitiesPrefs.expand(undefined)).toEqual([])
  })
  it('migrate one shared name and signature onto each address that has none', () => {
    const shared = {
      name: 'Jo',
      signature: 'sig',
      addresses: [{ email: 'a@b.co', default: true }, { email: '*@b.co', replyTo: 'r@b.co' }, { email: 'c@b.co', name: 'Own', signature: 'own' }]
    }
    const m = identitiesPrefs.migrate(shared)
    expect(m).toEqual({
      addresses: [
        { email: 'a@b.co', name: 'Jo', signature: 'sig', replyTo: '', default: true },
        { email: '*@b.co', name: 'Jo', signature: 'sig', replyTo: 'r@b.co', default: false },
        { email: 'c@b.co', name: 'Own', signature: 'own', replyTo: '', default: false }
      ]
    })
    expect(s.check(identitiesPrefs.schema, m).ok).toBe(true)
    // The current shape passes through; a second migrate changes nothing.
    expect(identitiesPrefs.migrate(m)).toEqual(m)
    expect(identitiesPrefs.migrate({ name: '', signature: '' })).toEqual({ addresses: [] })
    expect(s.check(identitiesPrefs.schema, { name: 'Jo', addresses: [] }).ok).toBe(false)
  })
  it('expand gives each address its own name and signature', () => {
    const sec = {
      addresses: [
        { email: 'a@b.co', name: 'A', signature: 'sig A' },
        { email: '*@c.co', name: 'C', signature: 'sig C', replyTo: 'r@c.co', default: true }
      ]
    }
    expect(identitiesPrefs.expand(sec)).toEqual([
      { name: 'A', email: 'a@b.co', replyTo: '', signature: 'sig A', default: false },
      { name: 'C', email: '*@c.co', replyTo: 'r@c.co', signature: 'sig C', default: true }
    ])
    expect(identitiesPrefs.displayName(sec)).toBe('C')
    expect(identitiesPrefs.displayName({ addresses: [{ email: 'a@b.co', name: 'A' }] })).toBe('A')
    expect(identitiesPrefs.displayName(undefined)).toBe('')
  })
  it('use one lowercase path per address', () => {
    expect(normalizeLogin(' Jo@example.com ')).toBe('jo@example.com')
    expect(prefsPath('DAN@example.com')).toBe('users/dan@example.com/prefs.json')
    expect(() => userDir('../etc/passwd')).toThrow()
    expect(() => userDir('a/b@c.co')).toThrow()
  })
  it('name an owner layer for every section', () => {
    for (const [name, m] of Object.entries(SECTIONS)) {
      expect(m.SECTION).toBe(name)
      expect(LAYERS).toContain(m.OWNER)
      expect(s.check(m.schema, m.defaults()).ok).toBe(true)
    }
  })
})

describe('events', () => {
  it('check the plan examples', () => {
    expect(checkEvent('folder', { path: 'INBOX', total: 4120, unseen: 3 }).ok).toBe(true)
    expect(checkEvent('new', { folder: 'INBOX', uids: [88231], from: 'A', subject: 'B' }).ok).toBe(true)
    expect(checkEvent('expunged', { folder: 'INBOX', uids: [88190] }).ok).toBe(true)
    expect(checkEvent('session', { state: 'expired' }).ok).toBe(true)
    expect(checkEvent('session', { state: 'other' }).ok).toBe(false)
    expect(checkEvent('nope', {}).ok).toBe(false)
    expect(Object.keys(EVENTS).sort()).toEqual(['expunged', 'folder', 'new', 'session'])
  })
  it('format SSE frames', () => {
    expect(formatEvent('session', { state: 'expired' })).toBe('event: session\ndata: {"state":"expired"}\n\n')
    expect(() => formatEvent('folder', { path: 'INBOX' })).toThrow()
    expect(PING_FRAME).toBe(': ping\n\n')
  })
})

describe('routes', () => {
  it('build page links', () => {
    expect(href('login')).toBe('/login')
    expect(href('compose', { mode: 'reply', folder: 'INBOX', uid: 42 })).toBe('/compose?mode=reply&folder=INBOX&uid=42')
    expect(href('options', { panel: 'password' })).toBe('/options/password')
    expect(href('search', { folder: 'INBOX.Lists FSB', q: 'a&b' })).toBe('/search?folder=INBOX.Lists+FSB&q=a%26b')
    expect(href('mail', { folder: 'INBOX' })).toBe('/?folder=INBOX')
    expect(href('folders')).toBe('/folders')
  })
  it('reject bad links', () => {
    expect(() => href('nope')).toThrow()
    expect(() => href('compose', { mode: 'bogus' })).toThrow()
    expect(() => href('options', {})).toThrow()
    expect(() => href('folders', { x: 1 })).toThrow()
  })
  it('name a layer for every page', () => {
    for (const p of Object.values(PAGES)) expect(LAYERS).toContain(p.layer)
  })
})

describe('registries', () => {
  it('check entries', () => {
    expect(s.check(REGISTRIES.nav, { id: 'folders', layer: 'folders', label: 'folders.nav', icon: 'folders', to: '/folders' }).value.order).toBe(500)
    expect(s.check(REGISTRIES.messageAction, { id: 'x', layer: 'mail', label: 'l', icon: 'reply', run: () => {} }).ok).toBe(true)
    expect(s.check(REGISTRIES.messageAction, { id: 'x', layer: 'mail', label: 'l', icon: 'reply', run: 1 }).ok).toBe(false)
    expect(s.check(REGISTRIES.optionsPanel, { id: 'theme', layer: 'themes', label: 'l', icon: 'theme', component: {} }).ok).toBe(true)
    expect(s.check(REGISTRIES.sidebar, { id: 'folders', layer: 'mail', component: {}, tools: {} }).ok).toBe(true)
    expect(s.check(REGISTRIES.sidebar, { id: 'folders', layer: 'mail', component: {}, tools: 'x' }).ok).toBe(false)
    const aside = { id: 'assistant', layer: 'ai', component: {}, label: 'ai.pane', icon: 'assistant', iconOff: 'assistantOff', enabled: () => true }
    expect(s.check(REGISTRIES.aside, aside).value.order).toBe(500)
    expect(s.check(REGISTRIES.aside, { ...aside, enabled: true }).ok).toBe(false)
    expect(s.check(REGISTRIES.aside, { ...aside, label: undefined }).ok).toBe(false)
  })
})

describe('theme tokens', () => {
  it('match plan #spec-themes', () => {
    expect(Object.keys(THEME_TOKENS)).toEqual(['titleBar', 'error', 'folderPane', 'background', 'listHeader', 'folderText',
      'link', 'text', 'accent', 'specialFolder', 'altRow', 'quote1', 'quote2', 'noSelectFolder'])
    for (const base of Object.values(NEUTRAL_TOKENS)) expect(THEME_TOKENS).toHaveProperty(base)
    expect(cssVar('noSelectFolder')).toBe('--bm-no-select-folder')
  })
  it('accept the Boo 2 example', () => {
    const boo2 = {
      id: 'boo2', name: 'Boo 2', base: 'light',
      colors: { titleBar: '#e56f7f', error: '#ff0000', folderPane: '#5e3819', background: '#ffffff', listHeader: '#e56f7f',
        folderText: '#ffffff', link: '#222222', text: '#000000', accent: '#a12b3b', specialFolder: '#e56f7f',
        altRow: '#eeeeee', quote1: '#800000', quote2: '#ff0000', noSelectFolder: '#ffdd11' }
    }
    expect(s.check(theme, boo2).errors).toEqual([])
    expect(s.check(theme, { ...boo2, colors: { ...boo2.colors, text: 'black' } }).ok).toBe(false)
  })
})

describe('kit api', () => {
  it('lists every widget in plan #spec-kit', () => {
    for (const w of ['BmButton', 'BmMenuButton', 'BmIcon', 'BmInput', 'BmTextarea', 'BmCheckbox', 'BmSelect', 'BmCombobox',
      'BmFileDrop', 'BmFileChip', 'BmProgress', 'BmDialog', 'BmToast', 'BmTooltip', 'BmBadge', 'BmVirtualList',
      'BmSplitPane', 'BmTabs', 'BmEmptyState', 'BmSpinner']) expect(WIDGETS).toHaveProperty(w)
    expect(kebab('BmFileChip')).toBe('bm-file-chip')
  })
  it('requires an icon on BmButton and BmMenuButton', () => {
    expect(WIDGETS.BmButton.props.icon.required).toBe(true)
    expect(WIDGETS.BmMenuButton.props.icon.required).toBe(true)
  })
  it('maps the plan actions to their icons', () => {
    const plan = { compose: 'square-pen', reply: 'reply', replyAll: 'reply-all', forward: 'forward', delete: 'trash-2',
      move: 'folder-input', markRead: 'book-open-check', markUnread: 'book-x', flag: 'flag', thread: 'list-tree', sort: 'arrow-down-wide-narrow',
      viewSource: 'file-code', print: 'printer', send: 'send', saveDraft: 'save', attach: 'paperclip', remove: 'x',
      sendReceipt: 'mail-check', showImages: 'eye', search: 'search', folders: 'folder', options: 'settings',
      signOut: 'log-out', signIn: 'log-in', upload: 'upload' }
    expect(ACTION_ICONS).toMatchObject({ ...plan, assistant: 'bot', assistantOff: 'bot-off' })
    expect(ICON_NAMES_ALL.length).toBe(new Set([...Object.keys(ACTION_ICONS), ...Object.keys(OBJECT_ICONS)]).size)
  })
  it('keeps the phase 4 additions pending until 4.K lands', () => {
    expect(WIDGETS_ALL.BmMarkdown.props.source.required).toBe(true)
    expect(WIDGETS_ALL.BmMarkdown.slots).toHaveProperty('citation')
    expect(WIDGETS_ALL.BmProgress.props.tone).toEqual(expect.objectContaining({ default: 'normal', values: ['normal', 'warning'] }))
    for (const w of KIT_PENDING.widgets) {
      expect(WIDGET_NAMES_ALL).toContain(w)
      expect(WIDGET_NAMES).not.toContain(w)
    }
    for (const [w, props] of Object.entries(KIT_PENDING.props)) {
      for (const p of props) {
        expect(WIDGETS_ALL[w].props).toHaveProperty(p)
        expect(WIDGETS[w].props).not.toHaveProperty(p)
      }
    }
    for (const i of KIT_PENDING.icons) {
      expect(ICON_NAMES_ALL).toContain(i)
      expect(ICON_NAMES).not.toContain(i)
    }
    expect(WIDGET_NAMES.length + KIT_PENDING.widgets.length).toBe(WIDGET_NAMES_ALL.length)
  })
  it('describes every prop', () => {
    for (const [name, w] of Object.entries(WIDGETS_ALL)) {
      for (const [p, d] of Object.entries(w.props)) {
        expect(d.type, `${name}.${p}`).toBeTruthy()
        if (d.required) expect('default' in d, `${name}.${p}`).toBe(false)
      }
    }
  })
})

describe('adapter contracts', () => {
  it('list the methods from the brief', () => {
    expect(Object.keys(MAIL_STORE.methods)).toEqual(expect.arrayContaining(['listFolders', 'createFolder', 'renameFolder',
      'deleteFolder', 'subscribeFolder', 'listMessages', 'fetchMessage', 'fetchPart', 'fetchSource', 'fetchSources', 'setFlags',
      'moveMessages', 'copyMessages', 'deleteMessages', 'appendMessage', 'search', 'watch', 'fetchHeaders']))
    expect(MAIL_STORE.methods.fetchHeaders.phase).toBe('ai')
    expect(Object.keys(SUBMITTER.methods)).toContain('send')
    expect(Object.keys(SIEVE_STORE.methods)).toEqual(expect.arrayContaining(['getScript', 'putScript', 'checkScript', 'setActive']))
  })
  it('suites register their tests', () => {
    const names = []
    const t = {
      describe: (n, fn) => fn(), it: n => names.push(n), expect, beforeAll: vi.fn(), afterAll: vi.fn()
    }
    mailStoreSuite(t, async () => ({}))
    submitterSuite(t, async () => ({}))
    sieveStoreSuite(t, async () => ({}))
    expect(names.length).toBeGreaterThan(14)
    expect(t.beforeAll).toHaveBeenCalledTimes(3)
    expect(names.filter(n => n.endsWith('(ai)'))).toEqual([])
    names.length = 0
    mailStoreSuite(t, async () => ({}), { ai: true })
    expect(names.filter(n => n.endsWith('(ai)')).length).toBe(2)
  })
  it('build test messages with CRLF', () => {
    const m = new TextDecoder().decode(testMessage({ subject: 'Hi', attachment: { name: 'a.txt', content: 'x' } }))
    expect(m).toMatch(/^From: .*\r\nTo: /)
    expect(m).toContain('Subject: Hi\r\n')
    expect(m).toContain('filename="a.txt"')
  })
})
