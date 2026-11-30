// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { reactive, nextTick } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import messages from '../messages.js'
import { folders as coreFolders, configureFolders, applyCounts, clearFolders } from '#layers/core/stores/folders.js'
import {
  notifyStore, titleWithCount, installNotify, inboxUnseen, clearNotify, requestPermission
} from '../stores/notify.js'

class FakeNotification {
  static permission = 'granted'
  static shown = []
  static async requestPermission() { return FakeNotification.permission }
  constructor(title, opts) { this.title = title; this.opts = opts; this.closed = false; FakeNotification.shown.push(this) }
  close() { this.closed = true }
}

function fakeWindow({ hidden = true } = {}) {
  const doc = { title: 'boomail', hidden, hasFocus: () => !hidden, querySelector: () => null }
  return { document: doc, Notification: FakeNotification, focused: 0, focus() { this.focused++ } }
}

function setup({ prefs, hidden, folders } = {}) {
  const stubs = createPluginStubs({ reactive, prefs })
  stubs.$t.add('notify', messages)
  const pushed = []
  const after = []
  const router = { push: p => pushed.push(p), afterEach: fn => { after.push(fn); return () => after.splice(after.indexOf(fn), 1) } }
  const win = fakeWindow({ hidden })
  const uninstall = installNotify({ $events: stubs.$events, $prefs: stubs.$prefs, $t: stubs.$t, router, win, folders })
  return { stubs, router, pushed, after, win, uninstall }
}

const newMail = { folder: 'INBOX', uids: [88231], from: 'Ann <ann@example.com>', subject: 'Lunch' }

describe('titleWithCount', () => {
  it('adds, replaces and removes the count', () => {
    expect(titleWithCount('boomail', 3)).toBe('(3) boomail')
    expect(titleWithCount('(3) boomail', 5)).toBe('(5) boomail')
    expect(titleWithCount('(3) boomail', 0)).toBe('boomail')
    expect(titleWithCount('(5) boomail', 5)).toBe('(5) boomail')
  })

  it('uses the given count text and removes an earlier one', () => {
    expect(titleWithCount('boomail', 3, '{title} [{n}]')).toBe('boomail [3]')
    expect(titleWithCount('boomail [3]', 4, '{title} [{n}]')).toBe('boomail [4]')
    expect(titleWithCount('boomail [4]', 2)).toBe('(2) boomail')
    expect(titleWithCount('(2) boomail', 0, '{title} [{n}]')).toBe('boomail')
    expect(titleWithCount('boomail', 1, 'no placeholders')).toBe('(1) boomail')
  })
})

describe('installNotify', () => {
  let t
  beforeEach(() => { FakeNotification.permission = 'granted'; FakeNotification.shown = [] })
  afterEach(() => t?.uninstall())

  it('keeps folder counts and the title count', () => {
    t = setup()
    t.stubs.emit('folder', { path: 'INBOX', total: 4120, unseen: 3 })
    t.stubs.emit('folder', { path: 'Lists.FSB', total: 10, unseen: 2 })
    expect(notifyStore.folders).toEqual({ INBOX: { total: 4120, unseen: 3 }, 'Lists.FSB': { total: 10, unseen: 2 } })
    expect(inboxUnseen()).toBe(3)
    expect(t.win.document.title).toBe('(3) boomail')
    t.stubs.emit('folder', { path: 'INBOX', total: 4120, unseen: 0 })
    expect(t.win.document.title).toBe('boomail')
  })

  it('puts the count back after a page sets its title', async () => {
    t = setup()
    t.stubs.emit('folder', { path: 'INBOX', total: 1, unseen: 1 })
    t.win.document.title = 'Compose - boomail'
    t.after.forEach(fn => fn())
    await Promise.resolve()
    expect(t.win.document.title).toBe('(1) Compose - boomail')
  })

  it('shows a silent notification for new mail in the background', () => {
    t = setup()
    t.stubs.emit('new', newMail)
    expect(FakeNotification.shown).toHaveLength(1)
    const n = FakeNotification.shown[0]
    expect(n.title).toBe('New mail from Ann <ann@example.com>')
    expect(n.opts).toMatchObject({ body: 'Lunch', silent: true, tag: 'boomail-INBOX' })
    n.onclick()
    expect(t.pushed).toEqual(['/?folder=INBOX&uid=88231'])
    expect(t.win.focused).toBe(1)
    expect(n.closed).toBe(true)
  })

  it('sums up many new messages', () => {
    t = setup()
    t.stubs.emit('new', { ...newMail, uids: [1, 2, 3], subject: '' })
    expect(FakeNotification.shown[0].title).toBe('3 new messages')
    expect(FakeNotification.shown[0].opts.body).toBe('Newest from Ann <ann@example.com>: (no subject)')
  })

  it('stays quiet when the tab is in front', () => {
    t = setup({ hidden: false })
    t.stubs.emit('new', newMail)
    expect(FakeNotification.shown).toHaveLength(0)
  })

  it('stays quiet when the pref is off', async () => {
    t = setup()
    await t.stubs.$prefs.set('notify', { browser: false })
    t.stubs.emit('new', newMail)
    expect(FakeNotification.shown).toHaveLength(0)
  })

  it('stays quiet without permission', () => {
    FakeNotification.permission = 'denied'
    t = setup()
    t.stubs.emit('new', newMail)
    expect(FakeNotification.shown).toHaveLength(0)
    expect(notifyStore.permission).toBe('denied')
  })

  it('clears counts when the session expires', () => {
    t = setup()
    t.stubs.emit('folder', { path: 'INBOX', total: 1, unseen: 1 })
    t.stubs.emit('session', { state: 'expired' })
    expect(notifyStore.folders).toEqual({})
    expect(t.win.document.title).toBe('boomail')
  })

  it('clears counts on sign out', () => {
    t = setup()
    t.stubs.emit('folder', { path: 'INBOX', total: 1, unseen: 4 })
    clearNotify(t.win)
    expect(t.win.document.title).toBe('boomail')
    expect(inboxUnseen()).toBe(0)
  })

  it('stops listening on uninstall', () => {
    t = setup()
    t.uninstall()
    t.stubs.emit('folder', { path: 'INBOX', total: 1, unseen: 1 })
    expect(notifyStore.folders).toEqual({})
    t = null
  })

  it('asks for permission', async () => {
    FakeNotification.permission = 'default'
    t = setup()
    expect(notifyStore.permission).toBe('default')
    FakeNotification.permission = 'granted'
    expect(await requestPermission()).toBe('granted')
  })

  it('knows when the browser has no notifications', () => {
    const stubs = createPluginStubs({ reactive })
    const off = installNotify({ $events: stubs.$events, $prefs: stubs.$prefs, $t: stubs.$t, win: { document: { title: 'x' } } })
    expect(notifyStore.permission).toBe('unsupported')
    off()
  })
})

const inbox = unseen => ({ path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 10, unseen, subscribed: true, noSelect: false })

describe('title count', () => {
  let t
  beforeEach(() => { clearFolders() })
  afterEach(() => { t?.uninstall(); clearFolders() })

  it('drops the prefix when INBOX unseen goes from 1 to 0', () => {
    t = setup()
    t.stubs.emit('folder', { path: 'INBOX', total: 10, unseen: 1 })
    expect(t.win.document.title).toBe('(1) boomail')
    t.stubs.emit('folder', { path: 'INBOX', total: 10, unseen: 0 })
    expect(t.win.document.title).toBe('boomail')
  })

  it('adds "(2) " when INBOX unseen goes from 0 to 2', () => {
    t = setup()
    t.stubs.emit('folder', { path: 'INBOX', total: 10, unseen: 0 })
    expect(t.win.document.title).toBe('boomail')
    t.stubs.emit('folder', { path: 'INBOX', total: 12, unseen: 2 })
    expect(t.win.document.title).toBe('(2) boomail')
  })

  it('ignores other folders', () => {
    t = setup()
    t.stubs.emit('folder', { path: 'Lists', total: 10, unseen: 5 })
    expect(t.win.document.title).toBe('boomail')
  })

  it('follows a folder refresh in core\'s folder store, down and up', async () => {
    let unseen = 1
    const api = createPluginStubs({ reactive, api: { 'folders.list': () => ({ delimiter: '.', folders: [inbox(unseen)] }) } }).$api
    configureFolders({ api })
    t = setup({ folders: coreFolders })
    await coreFolders.load()
    await nextTick()
    expect(t.win.document.title).toBe('(1) boomail')

    // The message was read; the folder pane's Refresh or the list reload loads the tree again.
    unseen = 0
    await coreFolders.load()
    await nextTick()
    expect(t.win.document.title).toBe('boomail')

    unseen = 2
    await coreFolders.load()
    await nextTick()
    expect(t.win.document.title).toBe('(2) boomail')
  })

  it('follows counts that core applies from events', async () => {
    coreFolders.list = [inbox(3)]
    t = setup({ folders: coreFolders })
    expect(t.win.document.title).toBe('(3) boomail')
    applyCounts({ path: 'INBOX', total: 10, unseen: 0 })
    await nextTick()
    expect(t.win.document.title).toBe('boomail')
  })
})

