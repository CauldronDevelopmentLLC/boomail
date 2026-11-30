// @vitest-environment happy-dom
// The list and the reader publish what the user looks at to this.$pageContext
// (shared/page-context.js), follow movesAccepted, and work the same without it.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import MailListPane from '../components/list/MailListPane.vue'
import MailMessageList from '../components/list/MailMessageList.vue'
import ReaderPane from '../components/reader/ReaderPane.vue'
import listMessages from '../lib/list/messages.js'
import readerMessages from '../lib/reader/messages.js'
import { publish, unpublish, onPageEvent } from '../lib/page-context.js'
import { clearMailList, listFor, mailList, applyMoves } from '../stores/list.js'
import { kitStubs, RouterLink } from './list/kit-stubs.js'
import { TREE, row, listStub } from './list/fixtures.js'

const mailMessages = Object.fromEntries(Object.entries({ ...readerMessages, ...listMessages }).map(([k, v]) => [`mail.${k}`, v]))

function plugins({ withContext = true, api = {} } = {}) {
  const stubs = createPluginStubs({
    reactive,
    messages: mailMessages,
    prefs: { ...defaultPrefs(), list: { ...defaultPrefs().list, threadFolders: [] } },
    api: { 'mail.actions': b => ({ count: b.uids.length, next: null, previous: null }), ...api }
  })
  const globals = { ...stubs.globals }
  if (!withContext) delete globals.$pageContext
  return { stubs, globals }
}

function mountList(props, opts = {}) {
  const calls = []
  const { stubs, globals } = plugins({ ...opts, api: { 'mail.list': listStub(5, calls), ...opts.api } })
  const w = mount(MailListPane, { props, global: { mocks: globals, stubs: { ...kitStubs, RouterLink } } })
  return { w, stubs, calls }
}

const select = (w, keys) => w.findComponent(MailMessageList).vm.$emit('update:selected', keys)

const flags = { seen: true, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }
const noList = { id: null, post: null, help: null, subscribe: null, unsubscribe: null, archive: null, owner: null }
const msg = (o = {}) => ({
  folder: 'INBOX', uid: 5, uidValidity: 7, messageId: '<m@x>', inReplyTo: null, references: [],
  from: [{ name: 'Ann', address: 'ann@example.com' }], to: [], cc: [], replyTo: [],
  date: '2026-11-01T10:00:00.000Z', subject: 'Hello', priority: 'normal', flags,
  dateOffset: null, show: 'text', html: null, text: 'Hi', charsetNotice: null,
  parts: [], list: noList, mdn: null, ...o
})

function mountReader(props = { folder: 'INBOX', uid: 5 }, opts = {}) {
  const { stubs, globals } = plugins({ ...opts, api: { 'mail.get': q => msg({ folder: q.folder, uid: q.uid }), ...opts.api } })
  const w = mount(ReaderPane, {
    props: { folders: TREE.folders, ...props },
    global: { mocks: { ...globals, $router: { push() {}, resolve: p => ({ href: p }) } }, stubs: kitStubs }
  })
  return { w, stubs }
}

let warn
beforeEach(() => {
  clearMailList()
  warn = vi.spyOn(console, 'warn')
})
afterEach(() => warn.mockRestore())

describe('the list in the page context', () => {
  it('publishes the folder, the view and the selection with uidValidity', async () => {
    const { w, stubs } = mountList({ folder: 'INBOX', folders: TREE.folders })
    await flushPromises()
    const pc = stubs.$pageContext
    expect(pc.snapshot()).toMatchObject({ view: 'list', folder: 'INBOX', selection: [], message: null })
    await select(w, [5, 3])
    expect(pc.snapshot().selection).toEqual([
      { folder: 'INBOX', uid: 5, uidValidity: 1 },
      { folder: 'INBOX', uid: 3, uidValidity: 1 }
    ])
    await select(w, [])
    expect(pc.selection).toEqual([])
  })

  it('follows a folder change and clears when it leaves', async () => {
    const { w, stubs } = mountList({ folder: 'INBOX', folders: TREE.folders })
    await flushPromises()
    await select(w, [4])
    await w.setProps({ folder: 'Lists.FSB' })
    await flushPromises()
    const pc = stubs.$pageContext
    expect(pc.folder).toBe('Lists.FSB')
    expect(pc.selection).toEqual([])
    await select(w, [2])
    expect(pc.selection).toEqual([{ folder: 'Lists.FSB', uid: 2, uidValidity: 1 }])
    w.unmount()
    expect(pc.snapshot()).toMatchObject({ view: '', folder: '', selection: [] })
  })

  it('publishes search results as the search view, with refs from the rows', async () => {
    const rows = [{ ...row(8), folder: 'INBOX' }, { ...row(9), folder: 'INBOX.Sent' }]
    const source = {
      id: 'q1', label: 'Results', grouped: true, emptyText: '', folder: 'INBOX',
      load: async () => ({ total: rows.length, messages: rows })
    }
    const { w, stubs } = mountList({ source, folders: TREE.folders })
    await flushPromises()
    const pc = stubs.$pageContext
    expect(pc.snapshot()).toMatchObject({ view: 'search', folder: 'INBOX', selection: [] })
    await select(w, ['INBOX.Sent\u00009', 'INBOX\u00008'])
    expect(pc.selection).toEqual([{ folder: 'INBOX.Sent', uid: 9 }, { folder: 'INBOX', uid: 8 }])
    // A source without a folder (all folders, correspondence): folder ''.
    await w.setProps({ source: { ...source, id: 'q2', folder: undefined } })
    await flushPromises()
    expect(pc.snapshot()).toMatchObject({ view: 'search', folder: '', selection: [] })
  })

  it('drops the moved rows and loads again on movesAccepted', async () => {
    const { w, stubs, calls } = mountList({ folder: 'INBOX', folders: TREE.folders })
    await flushPromises()
    await select(w, [5, 4])
    listFor('Lists.FSB').loadedAt = Date.now()
    const before = calls.length
    stubs.$pageContext.emit('movesAccepted', { moves: [{ folder: 'INBOX', uid: 5, target: 'Lists.FSB' }] })
    expect(listFor('INBOX').messages.map(m => m.uid)).not.toContain(5)
    await nextTick()
    expect(stubs.$pageContext.selection).toEqual([{ folder: 'INBOX', uid: 4, uidValidity: 1 }])
    await flushPromises()
    expect(calls.length).toBe(before + 1)
    expect(mailList.folders['Lists.FSB'].stale).toBe(true)
    expect(w.emitted('changed')).toBeTruthy()
  })

  it('does not reload for moves between other folders', async () => {
    const { stubs, calls } = mountList({ folder: 'INBOX', folders: TREE.folders })
    await flushPromises()
    const before = calls.length
    stubs.$pageContext.emit('movesAccepted', { moves: [{ folder: 'Spam', uid: 1, target: 'Projects' }] })
    await flushPromises()
    expect(calls.length).toBe(before)
  })

  it('searches a source again, fresh, on movesAccepted', async () => {
    const loads = []
    const source = { id: 'q1', label: 'Results', grouped: false, emptyText: '', load: async q => { loads.push(q); return { total: 1, messages: [{ ...row(8), folder: 'INBOX' }] } } }
    const { stubs } = mountList({ source, folders: TREE.folders })
    await flushPromises()
    stubs.$pageContext.emit('movesAccepted', { moves: [{ folder: 'INBOX', uid: 8, target: 'Projects' }] })
    await flushPromises()
    expect(loads.at(-1).fresh).toBe(true)
  })

  it('works the same without $pageContext', async () => {
    const { w, calls } = mountList({ folder: 'INBOX', folders: TREE.folders }, { withContext: false })
    await flushPromises()
    await select(w, [5])
    expect(w.findAll('.row')).toHaveLength(5)
    expect(calls).toHaveLength(1)
    w.unmount()
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('the reader in the page context', () => {
  it('publishes the open message, with uidValidity once loaded, and clears when it leaves', async () => {
    const { w, stubs } = mountReader()
    const pc = stubs.$pageContext
    expect(pc.snapshot()).toMatchObject({ view: 'message', message: { folder: 'INBOX', uid: 5 } })
    await flushPromises()
    expect(pc.message).toEqual({ folder: 'INBOX', uid: 5, uidValidity: 7 })
    await w.setProps({ uid: 6 })
    expect(pc.message).toEqual({ folder: 'INBOX', uid: 6 })
    await flushPromises()
    expect(pc.message).toEqual({ folder: 'INBOX', uid: 6, uidValidity: 7 })
    w.unmount()
    expect(pc.snapshot()).toMatchObject({ view: '', message: null })
  })

  it('goes back to the list when movesAccepted takes the open message away', async () => {
    listFor('INBOX').messages = [row(5), row(4)]
    const { w, stubs } = mountReader()
    await flushPromises()
    stubs.$pageContext.emit('movesAccepted', { moves: [{ folder: 'INBOX', uid: 5, target: 'Projects' }] })
    expect(w.emitted('open')).toEqual([[null]])
    expect(listFor('INBOX').messages.map(m => m.uid)).toEqual([4])
    expect(mailList.folders.INBOX.stale).toBe(true)
  })

  it('stays on the message when other messages moved', async () => {
    const { w, stubs } = mountReader()
    await flushPromises()
    stubs.$pageContext.emit('movesAccepted', { moves: [{ folder: 'INBOX', uid: 4, target: 'Projects' }] })
    expect(w.emitted('open')).toBeUndefined()
    expect(w.emitted('changed')).toBeTruthy()
  })

  it('works the same without $pageContext', async () => {
    const { w } = mountReader(undefined, { withContext: false })
    await flushPromises()
    expect(w.text()).toContain('Hi')
    w.unmount()
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('page-context helpers', () => {
  it('do nothing without a store, and never throw', () => {
    expect(publish({}, 'mail:list', { view: 'list' })).toBe(false)
    expect(() => unpublish({}, 'mail:list')).not.toThrow()
    expect(typeof onPageEvent({}, 'movesAccepted', () => {})).toBe('function')
    const bad = { $pageContext: { set() { throw new Error('no') }, clear() { throw new Error('no') }, on() { throw new Error('no') } } }
    expect(publish(bad, 'mail:list', {})).toBe(false)
    expect(() => unpublish(bad, 'mail:list')).not.toThrow()
    expect(typeof onPageEvent(bad, 'movesAccepted', () => {})).toBe('function')
  })

  it('applyMoves drops cached rows and marks both folders stale', () => {
    listFor('INBOX').messages = [row(5), row(4)]
    listFor('INBOX').selected = [5]
    listFor('INBOX').total = 2
    listFor('Projects')
    applyMoves([{ folder: 'INBOX', uid: 5, target: 'Projects' }])
    expect(listFor('INBOX')).toMatchObject({ total: 1, selected: [], stale: true })
    expect(listFor('Projects').stale).toBe(true)
  })
})
