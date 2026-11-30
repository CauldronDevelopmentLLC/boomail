import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createApiStub, apiError } from '#shared/plugins.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import { session, configureSession, signedOut } from '../stores/session.js'
import { prefs, configurePrefs, onPrefsChange } from '../stores/prefs.js'
import { folders, configureFolders, applyCounts } from '../stores/folders.js'
import { onClear, clearStores } from '../stores/reset.js'

const SUMMARY = { user: 'ann@example.com', displayName: 'Ann', idleTimeout: 28800, prefs: { theme: 'boo2', language: 'en', timezone: 'UTC' } }
const TREE = {
  delimiter: '.',
  folders: [{ path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 3, unseen: 1, subscribed: true, noSelect: false }]
}

let doc, toLogin, api, calls

function setup(overrides = {}) {
  doc = defaultPrefs()
  calls = []
  api = createApiStub({
    'auth.login': () => SUMMARY,
    'auth.logout': () => undefined,
    'session.get': () => SUMMARY,
    'prefs.get': () => doc,
    'prefs.put': async body => {
      await new Promise(r => setTimeout(r, 1))
      doc = body
      return doc
    },
    'folders.list': () => TREE,
    ...overrides
  }, calls)
  toLogin = vi.fn()
  configureSession({ api, toLogin })
  configurePrefs({ api })
  configureFolders({ api })
}

beforeEach(() => {
  setup()
  clearStores()
  session.checked = false
})

describe('session store', () => {
  it('ready() loads the session and prefs once', async () => {
    doc.display.theme = 'dompie'
    doc.identities = { addresses: [{ email: 'ann@example.com', name: 'Ann', signature: '', replyTo: '', default: true }] }
    expect(await session.ready()).toBe(true)
    expect(await session.ready()).toBe(true)
    expect(calls.filter(c => c.id === 'session.get')).toHaveLength(1)
    expect(session).toMatchObject({ loggedIn: true, user: 'ann@example.com', displayName: 'Ann' })
    expect(prefs.loaded).toBe(true)
    expect(session.prefs.theme).toBe('dompie')
  })

  it('ready() is false without a session, and does not redirect', async () => {
    setup({ 'session.get': () => { throw apiError('AUTH_REQUIRED') } })
    expect(await session.ready()).toBe(false)
    expect(session.loggedIn).toBe(false)
    expect(calls[0].args[0]).toEqual({ noRedirect: true })
  })

  it('login sets the session and loads prefs', async () => {
    await session.login('Ann@Example.com', 'pw')
    expect(calls[0]).toEqual({ id: 'auth.login', args: [{ email: 'Ann@Example.com', password: 'pw' }] })
    expect(session.loggedIn).toBe(true)
    expect(session.user).toBe('ann@example.com')
    expect(prefs.loaded).toBe(true)
  })

  it('login passes errors on', async () => {
    setup({ 'auth.login': () => { throw apiError('AUTH_FAILED') } })
    await expect(session.login('a@b.co', 'x')).rejects.toMatchObject({ code: 'AUTH_FAILED' })
    expect(session.loggedIn).toBe(false)
  })

  it('logout clears every store and goes to login, even when the server fails', async () => {
    const cleared = vi.fn()
    const off = onClear(cleared)
    await session.login('ann@example.com', 'pw')
    await folders.load()
    setup({ 'auth.logout': () => { throw apiError('MAIL_SERVER') } })
    await session.logout()
    expect(session.loggedIn).toBe(false)
    expect(session.user).toBe('')
    expect(prefs.loaded).toBe(false)
    expect(folders.list).toEqual([])
    expect(cleared).toHaveBeenCalled()
    expect(toLogin).toHaveBeenCalled()
    off()
  })

  it('signedOut (401 or expired event) clears and goes to login', async () => {
    await session.login('ann@example.com', 'pw')
    await signedOut()
    expect(session.loggedIn).toBe(false)
    expect(toLogin).toHaveBeenCalledTimes(1)
  })
})

describe('prefs store', () => {
  it('get returns defaults before load', () => {
    expect(prefs.get('layout')).toEqual({ foldersWidth: 190 })
    expect(() => prefs.get('nope')).toThrow()
  })

  it('set saves the whole document and keeps both of two quick saves', async () => {
    await session.login('ann@example.com', 'pw')
    const changes = vi.fn()
    const off = onPrefsChange(changes)
    await Promise.all([
      prefs.set('layout', { foldersWidth: 240 }),
      prefs.set('notify', { browser: false })
    ])
    expect(doc.layout.foldersWidth).toBe(240)
    expect(doc.notify.browser).toBe(false)
    expect(prefs.get('layout').foldersWidth).toBe(240)
    expect(changes).toHaveBeenCalledTimes(2)
    off()
  })

  it('set checks the section first', async () => {
    await expect(prefs.set('layout', { foldersWidth: 1 })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'foldersWidth' })
    await expect(prefs.set('nope', {})).rejects.toThrow()
    expect(calls.some(c => c.id === 'prefs.put')).toBe(false)
  })

  it('a display change updates the session summary', async () => {
    await session.login('ann@example.com', 'pw')
    await prefs.set('display', { ...prefs.get('display'), theme: 'slashdot' })
    expect(session.prefs.theme).toBe('slashdot')
    await prefs.set('identities', { addresses: [{ email: 'ann@example.com', name: 'Ann Other', default: true }] })
    expect(session.displayName).toBe('Ann Other')
  })
})

describe('folders store', () => {
  it('loads the tree and applies live counts', async () => {
    await folders.load({ sizes: true })
    expect(calls[0]).toEqual({ id: 'folders.list', args: [{ sizes: true }] })
    expect(folders.byPath('INBOX').unseen).toBe(1)
    applyCounts({ path: 'INBOX', total: 5, unseen: 2 })
    applyCounts({ path: 'Nope', total: 1, unseen: 1 })
    expect(folders.byPath('INBOX')).toMatchObject({ total: 5, unseen: 2 })
    expect(folders.byPath('Nope')).toBe(null)
  })

  it('gives the tree in display order, all or subscribed only, and follows count changes', async () => {
    const mk = (path, extra = {}) => ({ path, name: path.split('.').pop(), parent: path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : null,
      level: 0, role: null, total: 0, unseen: 0, subscribed: true, noSelect: false, ...extra })
    setup({ 'folders.list': () => ({ delimiter: '.', folders: [mk('Zed'), mk('Old', { subscribed: false }), mk('INBOX', { role: 'inbox' }), mk('Lists.A')] }) })
    await folders.load()
    expect(folders.ordered.map(f => [f.path, f.depth])).toEqual([['INBOX', 0], ['Lists', 0], ['Lists.A', 1], ['Old', 0], ['Zed', 0]])
    expect(folders.orderedSubscribed.map(f => f.path)).toEqual(['INBOX', 'Lists', 'Lists.A', 'Zed'])
    applyCounts({ path: 'Zed', total: 9, unseen: 4 })
    expect(folders.ordered.find(f => f.path === 'Zed').unseen).toBe(4)
  })

  it('keeps the error', async () => {
    setup({ 'folders.list': () => { throw apiError('MAIL_SERVER') } })
    await expect(folders.load()).rejects.toMatchObject({ code: 'MAIL_SERVER' })
    expect(folders.error.code).toBe('MAIL_SERVER')
    expect(folders.loading).toBe(false)
  })
})
