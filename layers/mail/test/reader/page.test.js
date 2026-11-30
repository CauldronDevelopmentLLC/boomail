// @vitest-environment happy-dom
// The message view page at /message: Back, Previous and Next in the list
// order, keys, and Delete or Move returning to the list.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import { configureFolders, clearFolders } from '#layers/core/stores/folders.js'
import MessagePage from '../../pages/message/index.vue'
import messages from '../../lib/reader/messages.js'
import { listFor, clearMailList, mailList } from '../../stores/list.js'

const setListOrder = (folder, uids) => { listFor(folder).messages = uids.map(uid => ({ uid })) }
import { kitStubs, RouterLink } from '../list/kit-stubs.js'

const flags = (o = {}) => ({ seen: true, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false, ...o })
const noList = { id: null, post: null, help: null, subscribe: null, unsubscribe: null, archive: null, owner: null }
const msg = uid => ({
  folder: 'Lists.FSB', uid, uidValidity: 1, messageId: null, inReplyTo: null, references: [],
  from: [{ name: 'Ann', address: 'ann@example.com' }], to: [], cc: [], replyTo: [],
  date: '2026-11-01T10:00:00.000Z', subject: `Message ${uid}`, priority: 'normal', flags: flags(),
  dateOffset: null, show: 'text', html: null, text: 'Hi', charsetNotice: null, parts: [], list: noList, mdn: null
})
const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 3, unseen: 1, subscribed: true, noSelect: false },
  { path: 'Lists', name: 'Lists', parent: null, level: 0, role: null, total: 0, unseen: 0, subscribed: true, noSelect: true },
  { path: 'Lists.FSB', name: 'FSB', parent: 'Lists', level: 1, role: null, total: 3, unseen: 0, subscribed: true, noSelect: false }
]


let stubs, router, route, actions

function setup({ uid = 20, prefs = {}, back = null } = {}) {
  actions = []
  route = reactive({ query: { folder: 'Lists.FSB', uid: String(uid) } })
  router = {
    pushed: [], replaced: [], backs: 0,
    push(p) { router.pushed.push(p) },
    replace(p) { router.replaced.push(p); const q = new URLSearchParams(p.split('?')[1]); route.query = Object.fromEntries(q) },
    back() { router.backs++ },
    resolve: p => ({ href: '/boomail' + p })
  }
  window.history.replaceState({ back }, '')
  stubs = createPluginStubs({
    reactive,
    messages: Object.fromEntries(Object.entries(messages).map(([k, v]) => [`mail.${k}`, v])),
    prefs: { ...defaultPrefs(), ...prefs },
    api: {
      'mail.get': q => msg(q.uid),
      'mail.actions': body => { actions.push(body); return { count: 1, next: 99, previous: 98 } },
      'folders.list': () => ({ delimiter: '.', folders: FOLDERS })
    }
  })
  configureFolders({ api: stubs.$api })
  return mount(MessagePage, {
    attachTo: document.body,
    global: { mocks: { ...stubs.globals, $router: router, $route: route }, stubs: { ...kitStubs, RouterLink } }
  })
}

// Picks a folder in the Move dropdown, then clicks Move.
function pickAndMove(w, path) {
  w.findComponent(kitStubs.BmSelect).vm.$emit('update:modelValue', path)
  return w.vm.$nextTick().then(() => btn(w, 'move').vm.$emit('click'))
}
const btn = (w, action) => w.findAllComponents(kitStubs.BmButton).find(c => c.attributes('data-action') === action)
const key = k => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))

describe('message view page', () => {
  let w
  beforeEach(() => { clearMailList(); clearFolders() })
  afterEach(() => { w?.unmount(); w = null })

  it('shows only the message, with a Back button', async () => {
    w = setup()
    await flushPromises()
    expect(w.find('.subject').text()).toBe('Message 20')
    // The folder pane comes from core's layout, not from this page.
    expect(w.element.classList.contains('message-view')).toBe(true)
    expect(w.findComponent({ name: 'CoreTwoPane' }).exists()).toBe(false)
    expect(w.findComponent({ name: 'MailFolderPane' }).exists()).toBe(false)
    expect(btn(w, 'back').props('label')).toBe('Back')
    expect(btn(w, 'close')).toBeUndefined()
    expect(btn(w, 'copy')).toBeUndefined()
    // One menu: the phone's More menu, with the toolbar's actions.
    expect(w.findAllComponents(kitStubs.BmMenuButton).map(m => m.props('icon'))).toEqual(['more'])
    expect(btn(w, 'move').props('label')).toBe('Move to')
    expect(btn(w, 'delete-next')).toBeUndefined()
  })

  it('Back uses the browser history when the list came first', async () => {
    w = setup({ back: '/?folder=Lists.FSB' })
    await flushPromises()
    btn(w, 'back').vm.$emit('click')
    expect(router.backs).toBe(1)
    expect(router.pushed).toEqual([])
  })

  it('Back opens the folder list otherwise', async () => {
    w = setup({ back: '/search?q=x' })
    await flushPromises()
    btn(w, 'back').vm.$emit('click')
    expect(router.backs).toBe(0)
    expect(router.pushed).toEqual(['/?folder=Lists.FSB'])
  })

  it('falls back to the server order when the list is not loaded', async () => {
    w = setup()
    await flushPromises()
    key('j')
    expect(router.replaced.at(-1)).toBe('/message?folder=Lists.FSB&uid=99')
  })

  it('keys: j, k, arrows, Escape and Backspace', async () => {
    setListOrder('Lists.FSB', [30, 20, 10])
    w = setup()
    await flushPromises()
    key('j')
    expect(router.replaced.at(-1)).toBe('/message?folder=Lists.FSB&uid=10')
    await flushPromises()
    key('k')
    expect(router.replaced.at(-1)).toBe('/message?folder=Lists.FSB&uid=20')
    await flushPromises()
    key('ArrowLeft')
    expect(router.replaced.at(-1)).toBe('/message?folder=Lists.FSB&uid=30')
    await flushPromises()
    key('ArrowRight')
    expect(router.replaced.at(-1)).toBe('/message?folder=Lists.FSB&uid=20')
    key('Escape')
    key('Backspace')
    expect(router.pushed).toEqual(['/?folder=Lists.FSB', '/?folder=Lists.FSB'])
  })

  it('ignores keys typed in a field or with Ctrl', async () => {
    setListOrder('Lists.FSB', [30, 20, 10])
    w = setup()
    await flushPromises()
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }))
    expect(router.replaced).toEqual([])
    input.remove()
  })

  it('Delete goes back to the list it came from, without the message', async () => {
    setListOrder('Lists.FSB', [30, 20, 10])
    listFor('Lists.FSB').page = 3
    w = setup({ back: '/?folder=Lists.FSB' })
    await flushPromises()
    btn(w, 'delete').vm.$emit('click')
    await flushPromises()
    expect(actions.find(a => a.action === 'delete')).toMatchObject({ uids: [20] })
    expect(router.backs).toBe(1)
    expect(router.replaced).toEqual([])
    expect(router.pushed).toEqual([])
    expect(mailList.folders['Lists.FSB'].messages.map(m => m.uid)).toEqual([30, 10])
    expect(mailList.folders['Lists.FSB'].stale).toBe(true)
    // The list keeps its page.
    expect(mailList.folders['Lists.FSB'].page).toBe(3)
  })

  it('Move goes to the folder list when the message was opened directly', async () => {
    setListOrder('Lists.FSB', [30, 20, 10])
    w = setup()
    await flushPromises()
    await pickAndMove(w, 'INBOX')
    await flushPromises()
    expect(actions.find(a => a.action === 'move')).toMatchObject({ uids: [20], target: 'INBOX' })
    expect(router.replaced).toEqual([])
    expect(router.pushed.at(-1)).toBe('/?folder=Lists.FSB')
    expect(mailList.folders['Lists.FSB'].messages.map(m => m.uid)).toEqual([30, 10])
  })
})

describe('tooltips', () => {
  it('every reader toolbar button has a title', async () => {
    clearMailList()
    const w = setup()
    stubs.$registry.registerMessageAction({ id: 'reply', layer: 'compose', label: 'compose.reply', icon: 'reply', run: () => {} })
    await flushPromises()
    const bar = w.find('.reader-toolbar')
    const buttons = bar.findAllComponents(kitStubs.BmButton)
    expect(buttons.length).toBeGreaterThan(6)
    for (const b of buttons) {
      const name = b.attributes('data-action')
      // Registered actions (Reply, Forward...) come from other layers; the
      // kit shows their label as the tooltip.
      const tip = name === 'reply' ? b.props('label') : b.props('title')
      expect(tip, name).toMatch(/\S/)
      expect(tip, name).not.toMatch(/^mail\./)
    }
    w.unmount()
  })
})

describe('Back icon', () => {
  it('uses the list icon (backToList)', async () => {
    clearMailList()
    const w = setup()
    await flushPromises()
    expect(btn(w, 'back').props('icon')).toBe('backToList')
    // No Previous or Next buttons: those are keys only.
    expect(btn(w, 'previous')).toBeUndefined()
    expect(btn(w, 'next')).toBeUndefined()
    w.unmount()
  })
})
