// @vitest-environment happy-dom
// The folder pane as the sidebar on any page (no list mounted).
import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, toRaw, defineComponent, h } from 'vue'
import { createRouter, createMemoryHistory, RouterView } from 'vue-router'
import { createPluginStubs } from '#shared/plugins.js'
import { configureFolders, clearFolders, applyCounts } from '#layers/core/stores/folders.js'
import { sidebar } from '#layers/core/stores/sidebar.js'
import MailFolderPane from '../../components/folders/MailFolderPane.vue'
import MailCheckMail from '../../components/folders/MailCheckMail.vue'
import messages from '../../lib/list/messages.js'
import { kitStubs } from './kit-stubs.js'
import { setListReloader, listFor, clearMailList } from '../../stores/list.js'
import { apiError } from '#shared/plugins.js'
import { TREE } from './fixtures.js'

const mailMessages = Object.fromEntries(Object.entries(messages).map(([k, v]) => [`mail.${k}`, v]))
const Page = name => defineComponent({ name, render: () => h('div', { class: 'page-' + name }) })

async function setup(start, { folderList } = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Page('mail') },
      { path: '/message', component: Page('message') },
      { path: '/options/:panel', component: Page('options') },
      { path: '/compose', component: Page('compose') }
    ]
  })
  let calls = 0
  const stubs = createPluginStubs({ reactive, messages: mailMessages, api: { 'folders.list': () => { calls++; return folderList ? folderList(calls) : structuredClone(TREE) } } })
  configureFolders({ api: stubs.$api })
  router.push(start)
  await router.isReady()
  // MailCheckMail stands in for the top bar, where the sidebar entry's tools go.
  const Layout = { components: { MailFolderPane, MailCheckMail, RouterView }, template: '<div><MailCheckMail/><MailFolderPane/><RouterView/></div>' }
  const w = mount(Layout, { global: { plugins: [router], mocks: stubs.globals, stubs: kitStubs } })
  await flushPromises()
  return { w, router, stubs, calls: () => calls }
}

describe('folder pane on any page', () => {
  beforeEach(() => clearFolders())

  it('loads the folders itself and highlights nothing on a non-mail page', async () => {
    const { w, calls } = await setup('/options/display')
    expect(calls()).toBe(1)
    expect(w.findAll('li.folder')).toHaveLength(TREE.folders.length)
    expect(w.find('li.current').exists()).toBe(false)
    expect(w.find('.page-options').exists()).toBe(true)
  })

  it('goes to the mail list when a folder is clicked from another page', async () => {
    const { w, router } = await setup('/compose')
    await w.find('li[data-path="Lists.FSB"] a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/?folder=Lists.FSB')
    expect(w.find('li.current').attributes('data-path')).toBe('Lists.FSB')
    expect(w.find('.page-mail').exists()).toBe(true)
  })

  it('highlights INBOX on the bare mail page and the route folder on the message page', async () => {
    const { w, router } = await setup('/')
    expect(w.find('li.current').attributes('data-path')).toBe('INBOX')
    await router.push('/message?folder=Biz&uid=3')
    await flushPromises()
    expect(w.find('li.current').attributes('data-path')).toBe('Biz')
  })

  it('a click on a folder clears its quick filter; on the open folder it also reloads', async () => {
    clearMailList()
    const { w, router } = await setup('/')
    Object.assign(listFor('Lists.FSB'), { filter: 'plums', page: 3, selected: [4] })
    Object.assign(listFor('INBOX'), { filter: 'figs', page: 2 })
    const reloads = []
    const off = setListReloader(f => { reloads.push(f); return null })
    await w.find('li[data-path="Lists.FSB"] a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/?folder=Lists.FSB')
    expect(listFor('Lists.FSB')).toMatchObject({ filter: '', page: 1, selected: [] })
    // Another folder: the route change loads it; INBOX keeps its filter.
    expect(reloads).toEqual([])
    expect(listFor('INBOX').filter).toBe('figs')
    listFor('Lists.FSB').filter = 'pears'
    await w.find('li[data-path="Lists.FSB"] a').trigger('click')
    expect(listFor('Lists.FSB').filter).toBe('')
    expect(reloads).toEqual(['Lists.FSB'])
    off()
  })

  it('updates unread counts from the store', async () => {
    const { w } = await setup('/options/display')
    applyCounts({ path: 'INBOX', total: 4121, unseen: 9 })
    await flushPromises()
    expect(w.find('li[data-path="INBOX"] [data-widget="bm-badge"]').text()).toBe('9')
  })
})

describe('check all folders for new mail', () => {
  beforeEach(() => clearFolders())
  const refreshButton = w => w.findComponent(MailCheckMail).findComponent({ name: 'BmButton' })

  it('is "Check" with an icon on a desktop and the icon alone on a phone, with a tooltip; the folder pane has no Refresh of its own', async () => {
    const { w } = await setup('/')
    const b = refreshButton(w)
    expect(b.props('icon')).toBe('refresh')
    expect(b.props('title')).toBe('Check all folders for new mail')
    expect(b.props('label')).toBe('Check')
    sidebar.narrow = true
    try {
      await flushPromises()
      expect(refreshButton(w).props('label')).toBe('')
      expect(refreshButton(w).props('title')).toBe('Check all folders for new mail')
    } finally {
      sidebar.narrow = false
    }
    const paneButtons = w.findComponent(MailFolderPane).findAllComponents({ name: 'BmButton' })
    expect(paneButtons.filter(x => x.props('icon') === 'refresh')).toHaveLength(0)
  })

  it('reloads every folder count and the open list, busy while it runs', async () => {
    const newer = n => {
      const t = structuredClone(TREE)
      if (n > 1) for (const f of t.folders) if (f.path === 'Lists.IEEE') f.unseen = 7
      return t
    }
    const { w, calls } = await setup('/', { folderList: newer })
    let done
    const reloads = []
    const off = setListReloader(folder => { reloads.push(folder); return new Promise(r => { done = r }) })
    refreshButton(w).vm.$emit('click')
    await flushPromises()
    expect(calls()).toBe(2)
    expect(reloads).toEqual([undefined])
    expect(refreshButton(w).props('busy')).toBe(true)
    done()
    await flushPromises()
    expect(refreshButton(w).props('busy')).toBe(false)
    expect(w.find('li[data-path="Lists.IEEE"] [data-widget="bm-badge"]').text()).toBe('7')
    off()
  })

  it('updates counts only on a page with no list', async () => {
    const { w, calls } = await setup('/options/display')
    refreshButton(w).vm.$emit('click')
    await flushPromises()
    expect(calls()).toBe(2)
    expect(refreshButton(w).props('busy')).toBe(false)
  })

  it('shows an error as a toast', async () => {
    const { w, stubs } = await setup('/', { folderList: n => { if (n > 1) throw apiError('MAIL_SERVER', 'IMAP is down.'); return structuredClone(TREE) } })
    refreshButton(w).vm.$emit('click')
    await flushPromises()
    expect(stubs.toasts.at(-1)).toEqual({ message: 'Could not check for new mail: IMAP is down.', kind: 'error' })
    expect(w.findAll('li.folder')).toHaveLength(TREE.folders.length)
  })

  it('reloads the open folder when it is clicked again, not another folder', async () => {
    const { w, router, calls } = await setup('/?folder=Biz')
    const reloads = []
    const off = setListReloader(folder => { reloads.push(folder); return Promise.resolve() })
    await w.find('li[data-path="Biz"] a').trigger('click')
    await flushPromises()
    expect(reloads).toEqual(['Biz'])
    expect(calls()).toBe(2)
    await w.find('li[data-path="Projects"] a').trigger('click')
    await flushPromises()
    expect(reloads).toEqual(['Biz'])
    expect(router.currentRoute.value.fullPath).toBe('/?folder=Projects')
    off()
  })
})

describe('mail:sidebar plugin', () => {
  it('registers the folder pane in the sidebar registry, with check for new mail as its top bar tool', async () => {
    globalThis.defineNuxtPlugin = def => def
    const plugin = (await import('../../plugins/mail-sidebar.js')).default
    expect(plugin.dependsOn).toContain('core:registry')
    // The registry stub checks the entry against shared/registries.js.
    const stubs = createPluginStubs({ reactive })
    plugin.setup({ vueApp: { config: { globalProperties: stubs.globals } } })
    expect(stubs.$registry.sidebars).toHaveLength(1)
    expect(stubs.$registry.sidebar).toMatchObject({ id: 'folders', layer: 'mail', order: 100 })
    expect(toRaw(stubs.$registry.sidebar.component)).toBe(MailFolderPane)
    expect(toRaw(stubs.$registry.sidebar.tools)).toBe(MailCheckMail)
  })
})
