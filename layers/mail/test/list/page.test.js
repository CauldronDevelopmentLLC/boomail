// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { configureFolders, clearFolders, folders } from '#layers/core/stores/folders.js'
import MailIndexPage from '../../pages/index.vue'
import MailFolderPane from '../../components/folders/MailFolderPane.vue'
import messages from '../../lib/list/messages.js'
import { clearMailList } from '../../stores/list.js'
import { backToList } from '#layers/core/lib/return-to-list.js'
import { kitStubs, RouterLink } from './kit-stubs.js'
import { TREE, listStub } from './fixtures.js'

const mailMessages = Object.fromEntries(Object.entries(messages).map(([k, v]) => [`mail.${k}`, v]))

// What core's default layout does: the sidebar pane on the left, the page on the right.
const Layout = {
  components: { MailFolderPane, MailIndexPage },
  template: '<div><div class="left"><MailFolderPane/></div><div class="main"><MailIndexPage/></div></div>'
}

function setup(query = {}) {
  const pushed = []
  const replaced = []
  let folderCalls = 0
  const stubs = createPluginStubs({
    reactive,
    messages: mailMessages,
    api: {
      'folders.list': () => { folderCalls++; return structuredClone(TREE) },
      'mail.list': listStub(5)
    }
  })
  configureFolders({ api: stubs.$api })
  const route = reactive({ path: '/', query })
  const w = mount(Layout, {
    global: {
      mocks: { ...stubs.globals, $route: route, $router: { push: p => pushed.push(p), replace: p => replaced.push(p) } },
      stubs: { ...kitStubs, RouterLink }
    }
  })
  return { w, stubs, route, pushed, replaced, folderCalls: () => folderCalls }
}

describe('mail list page', () => {
  beforeEach(() => {
    clearFolders()
    clearMailList()
  })

  it('shows the folder pane and the INBOX list, and no reader', async () => {
    const { w, stubs } = setup()
    await flushPromises()
    expect(w.findAll('.left li.folder')).toHaveLength(TREE.folders.length)
    expect(w.find('li.current').attributes('data-path')).toBe('INBOX')
    expect(w.find('.main .list-pane').exists()).toBe(true)
    expect(stubs.calls.find(c => c.id === 'mail.list').args[0].folder).toBe('INBOX')
    expect(w.html()).not.toContain('reader')
  })

  it('opens a message in the message view', async () => {
    const { w, pushed } = setup({ folder: 'Biz' })
    await flushPromises()
    w.findComponent({ name: 'MailListPane' }).vm.$emit('open', 3)
    expect(pushed).toEqual(['/message?folder=Biz&uid=3'])
  })

  it('opens a draft in compose from Drafts (Enter)', async () => {
    const { w, pushed } = setup({ folder: 'INBOX.Drafts' })
    await flushPromises()
    w.findComponent({ name: 'MailListPane' }).vm.$emit('open', 1)
    expect(pushed).toEqual(['/compose?mode=draft&folder=INBOX.Drafts&uid=1'])
  })

  it('loads the list fresh after a mail operation went back to it', async () => {
    let { w, stubs } = setup({ folder: 'INBOX.Drafts' })
    await flushPromises()
    const lists = () => stubs.calls.filter(c => c.id === 'mail.list').length
    expect(lists()).toBe(1)
    w.unmount()
    // Coming back normally: the cached rows show.
    ;({ w, stubs } = setup({ folder: 'INBOX.Drafts' }))
    await flushPromises()
    expect(lists()).toBe(0)
    w.unmount()
    // Back from Save draft or Discard (core's backToList): a fresh load.
    backToList({ push: () => {} }, 'INBOX.Drafts')
    ;({ stubs } = setup({ folder: 'INBOX.Drafts' }))
    await flushPromises()
    expect(lists()).toBe(1)
  })

  it('sends an old ?uid= link to the message view', async () => {
    const { replaced } = setup({ folder: 'Lists.FSB', uid: '4' })
    await flushPromises()
    expect(replaced).toEqual(['/message?folder=Lists.FSB&uid=4'])
  })

  it('saves collapsed folders in prefs', async () => {
    const { w, stubs } = setup()
    await flushPromises()
    w.findComponent({ name: 'MailFolderTree' }).vm.$emit('toggle', 'Lists')
    await flushPromises()
    expect(stubs.$prefs.get('folders').collapsed).toEqual(['Lists'])
    expect(w.findAll('li.folder').map(l => l.attributes('data-path'))).not.toContain('Lists.FSB')
  })

  it('reloads the folder store after list actions', async () => {
    const { w, folderCalls } = setup()
    await flushPromises()
    expect(folders.loaded).toBe(true)
    w.findComponent({ name: 'MailListPane' }).vm.$emit('changed')
    await flushPromises()
    expect(folderCalls()).toBe(2)
  })
})

describe('folder pane order', () => {
  beforeEach(() => {
    clearFolders()
    clearMailList()
  })

  it('shows Sent subfolders right under Sent, from the store in any order', async () => {
    const tree = structuredClone(TREE)
    const sent = tree.folders.find(f => f.path === 'INBOX.Sent')
    tree.folders.push(
      { ...sent, path: 'INBOX.Sent Items', name: 'Sent Items', role: null },
      { ...sent, path: 'INBOX.Sent.2020', name: '2020', parent: 'INBOX.Sent', level: 2, role: null }
    )
    tree.folders.reverse()
    const stubs = createPluginStubs({ reactive, messages: mailMessages, api: { 'folders.list': () => tree, 'mail.list': listStub(1) } })
    configureFolders({ api: stubs.$api })
    const w = mount(Layout, {
      global: { mocks: { ...stubs.globals, $route: reactive({ path: '/', query: {} }), $router: { push() {}, replace() {} } }, stubs: { ...kitStubs, RouterLink } }
    })
    await flushPromises()
    const order = w.findAll('li.folder').map(l => l.attributes('data-path'))
    // "Sent Items" is a sibling of Sent under INBOX, after the special folders.
    expect(order.slice(0, 6)).toEqual(['INBOX', 'INBOX.Drafts', 'INBOX.Sent', 'INBOX.Sent.2020', 'INBOX.Trash', 'INBOX.Sent Items'])
    const options = w.findComponent({ name: 'MailListToolbar' }).findComponent({ name: 'BmSelect' }).props('options').map(o => o.value)
    expect(options.slice(1, 6)).toEqual(['INBOX.Drafts', 'INBOX.Sent', 'INBOX.Sent.2020', 'INBOX.Trash', 'INBOX.Sent Items'])
  })

  it('hides unsubscribed folders in the pane and the Move dropdown', async () => {
    const tree = structuredClone(TREE)
    for (const x of tree.folders) if (x.path === 'Biz' || x.path === 'Lists') x.subscribed = false
    const stubs = createPluginStubs({ reactive, messages: mailMessages, api: { 'folders.list': () => tree, 'mail.list': listStub(1) } })
    configureFolders({ api: stubs.$api })
    const w = mount(Layout, {
      global: { mocks: { ...stubs.globals, $route: reactive({ path: '/', query: {} }), $router: { push() {}, replace() {} } }, stubs: { ...kitStubs, RouterLink } }
    })
    await flushPromises()
    const shown = w.findAll('li.folder').map(l => l.attributes('data-path'))
    expect(shown).not.toContain('Biz')
    expect(shown).toContain('Lists.FSB')
    expect(w.find('li[data-path="Lists"] a').exists()).toBe(false)
    const options = w.findComponent({ name: 'MailListToolbar' }).findComponent({ name: 'BmSelect' }).props('options').map(o => o.value)
    expect(options).not.toContain('Biz')
  })
})
