// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import FoldersPanel from '../components/FoldersPanel.vue'
import RedirectPage from '../pages/folders.vue'
import { registerFolders } from '../lib/register.js'
import { createFolderStore } from './fake-store.js'
import { kitStubs } from './kit-stubs.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import FoldersDisplaySettings from '../components/FoldersDisplaySettings.vue'
import coreMessages from '#layers/core/messages/en.js'

const coreText = Object.fromEntries(Object.entries(coreMessages).map(([k, v]) => [`core.${k}`, v]))

// The page against the in-memory store, through the checked API stubs.
function setup(overrides = {}, prefs) {
  const store = createFolderStore()
  const api = {
    'folders.list': q => store.listFolders(q),
    'folders.create': async b => {
      const path = b.parent ? `${b.parent}.${b.name}` : b.name
      await store.createFolder(path)
      return { folder: (await store.listFolders({})).folders.find(f => f.path === path) }
    },
    'folders.update': async b => {
      let path = b.path
      if (b.name !== undefined) {
        const next = (b.parent ? `${b.parent}.` : '') + b.name
        if (next !== path) { await store.renameFolder(path, next); path = next }
      }
      if (b.subscribed !== undefined) await store.subscribeFolder(path, b.subscribed)
      return { folder: (await store.listFolders({})).folders.find(f => f.path === path) }
    },
    'folders.remove': async q => { await store.deleteFolder(q.path) },
    ...overrides
  }
  const stubs = createPluginStubs({ reactive, api, prefs, messages: coreText })
  registerFolders(stubs)
  const w = mount(FoldersPanel, { global: { mocks: stubs.globals, stubs: kitStubs() }, attachTo: document.body })
  return { w, store, stubs }
}

const row = (w, path) => w.find(`tr[data-path="${path}"]`)
const button = (el, icon) => el.find(`button[data-icon="${icon}"]`)

describe('folders panel', () => {
  it('lists folders, then fills in sizes and subtotals', async () => {
    const { w, stubs } = setup()
    await flushPromises()
    expect(stubs.calls.filter(c => c.id === 'folders.list').map(c => c.args[0])).toEqual([{ sizes: false }, { sizes: true }])
    expect(w.findAll('tbody tr')).toHaveLength(10)
    const lists = row(w, 'INBOX.Lists')
    expect(lists.find('.label').text()).toBe('Lists')
    expect(lists.find('.hint').text()).toBe('Holds folders only')
    expect(lists.find('.subtotal').text()).toBe('69 KB')
    expect(row(w, 'INBOX.Lists.FSB').find('.size').text()).toBe('49 KB')
    expect(row(w, 'INBOX.Lists.FSB').find('.subtotal').text()).toBe('')
    expect(row(w, 'INBOX.Lists.FSB').find('.unseen').text()).toBe('4')
    expect(w.find('tfoot .total').text()).toBe('5016')
    expect(w.find('tfoot .size').text()).toBe('1.1 MB')
    expect(w.find('[data-widget="BmSpinner"]').exists()).toBe(false)
  })

  it('locks rename and delete on special folders and their parents', async () => {
    const { w } = setup()
    await flushPromises()
    for (const p of ['INBOX', 'INBOX.Sent', 'INBOX.Trash']) {
      expect(button(row(w, p), 'rename').attributes('disabled')).toBeDefined()
      expect(button(row(w, p), 'delete').attributes('disabled')).toBeDefined()
    }
    expect(button(row(w, 'INBOX'), 'subscribe').attributes('disabled')).toBeDefined()
    expect(button(row(w, 'INBOX.Projects'), 'rename').attributes('disabled')).toBeUndefined()
  })

  it('creates a folder under INBOX by default', async () => {
    const { w, stubs, store } = setup()
    await flushPromises()
    await w.find('button[data-icon="createFolder"]').trigger('click')
    const dialog = w.find('[data-widget="BmDialog"]')
    expect(dialog.attributes('data-title')).toBe('New folder')
    expect(dialog.find('select').element.value).toBe('INBOX')
    await dialog.find('input').setValue('Work')
    await button(dialog, 'save').trigger('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'folders.create').args[0]).toEqual({ parent: 'INBOX', name: 'Work' })
    expect(store.map.has('INBOX.Work')).toBe(true)
    expect(stubs.toasts).toContainEqual({ message: 'Created INBOX.Work.', kind: 'success' })
    expect(w.find('[data-widget="BmDialog"]').exists()).toBe(false)
    expect(row(w, 'INBOX.Work').exists()).toBe(true)
  })

  it('checks the name before it calls the server', async () => {
    const { w, stubs } = setup()
    await flushPromises()
    await w.find('button[data-icon="createFolder"]').trigger('click')
    const dialog = w.find('[data-widget="BmDialog"]')
    await dialog.find('input').setValue('a.b')
    await dialog.find('input').trigger('keydown', { key: 'Enter' })
    expect(dialog.find('input').attributes('data-error')).toBe('The name cannot contain ".".')
    expect(stubs.calls.some(c => c.id === 'folders.create')).toBe(false)
  })

  it('shows a server name error in the dialog', async () => {
    const { w } = setup({ 'folders.create': () => { throw apiError('FOLDER_EXISTS', 'A folder named INBOX.Sent already exists.', 'name') } })
    await flushPromises()
    await w.find('button[data-icon="createFolder"]').trigger('click')
    const dialog = w.find('[data-widget="BmDialog"]')
    await dialog.find('input').setValue('Sent')
    await button(dialog, 'save').trigger('click')
    await flushPromises()
    expect(w.find('[data-widget="BmDialog"] input').attributes('data-error')).toBe(coreMessages['error.FOLDER_EXISTS'])
  })

  it('renames and moves a folder', async () => {
    const { w, stubs, store } = setup()
    await flushPromises()
    await button(row(w, 'INBOX.Projects'), 'rename').trigger('click')
    const dialog = w.find('[data-widget="BmDialog"]')
    expect(dialog.attributes('data-title')).toBe('Rename Projects')
    expect(dialog.find('input').element.value).toBe('Projects')
    const options = dialog.findAll('option').map(o => o.element.value)
    expect(options).toContain('INBOX.Lists')
    expect(options).not.toContain('INBOX.Projects')
    await dialog.find('input').setValue('Work')
    await dialog.find('select').setValue('INBOX.Lists')
    await button(dialog, 'save').trigger('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'folders.update').args[0]).toEqual({ path: 'INBOX.Projects', name: 'Work', parent: 'INBOX.Lists' })
    expect(store.map.has('INBOX.Lists.Work')).toBe(true)
    expect(stubs.toasts.at(-1)).toEqual({ message: 'Renamed INBOX.Projects to INBOX.Lists.Work.', kind: 'success' })
  })

  it('deletes a folder and its subfolders after a confirm', async () => {
    const removed = []
    const { w } = setup({ 'folders.remove': async q => { removed.push(q.path) } })
    await flushPromises()
    await button(row(w, 'INBOX.Lists.IEEE'), 'delete').trigger('click')
    const dialog = w.find('[data-widget="BmDialog"]')
    expect(dialog.attributes('data-title')).toBe('Delete IEEE?')
    expect(dialog.find('.main').text()).toBe('This deletes INBOX.Lists.IEEE and its 20 messages. You cannot undo this.')
    expect(dialog.find('.sub').text()).toBe('It also deletes 1 subfolder. That is 5 more messages.')
    expect(removed).toEqual([])
    await button(dialog, 'delete').trigger('click')
    await flushPromises()
    expect(removed).toEqual(['INBOX.Lists.IEEE'])
    expect(w.find('[data-widget="BmDialog"]').exists()).toBe(false)
  })

  it('cancels a delete', async () => {
    const { w, stubs } = setup()
    await flushPromises()
    await button(row(w, 'INBOX.Projects'), 'delete').trigger('click')
    await button(w.find('[data-widget="BmDialog"]'), 'cancel').trigger('click')
    expect(w.find('[data-widget="BmDialog"]').exists()).toBe(false)
    expect(stubs.calls.some(c => c.id === 'folders.remove')).toBe(false)
  })

  it('toggles a subscription in place', async () => {
    const { w, stubs } = setup()
    await flushPromises()
    const b = () => button(row(w, 'INBOX.Projects'), 'subscribe')
    expect(b().attributes('data-pressed')).toBe('true')
    await b().trigger('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'folders.update').args[0]).toEqual({ path: 'INBOX.Projects', subscribed: false })
    expect(b().attributes('data-pressed')).toBeUndefined()
    expect(b().attributes('data-title')).toBe('Subscribe to Projects')
    expect(stubs.toasts.at(-1).message).toBe('Unsubscribed from INBOX.Projects.')
  })

  it('shows an error with a retry when the tree does not load', async () => {
    let fail = true
    const store = createFolderStore()
    const { w } = setup({ 'folders.list': q => fail ? Promise.reject(apiError('MAIL_SERVER', 'IMAP is down.')) : store.listFolders(q) })
    await flushPromises()
    const empty = w.find('[data-widget="BmEmptyState"]')
    expect(empty.attributes('data-title')).toBe('Could not load the folders.')
    expect(empty.attributes('data-text')).toBe(coreMessages['error.MAIL_SERVER'])
    fail = false
    await button(empty, 'refresh').trigger('click')
    await flushPromises()
    expect(w.findAll('tbody tr')).toHaveLength(10)
  })

  it('keeps the tree when sizes fail', async () => {
    const store = createFolderStore()
    const { w, stubs } = setup({ 'folders.list': q => q.sizes ? Promise.reject(apiError('MAIL_SERVER', 'Slow.')) : store.listFolders(q) })
    await flushPromises()
    expect(w.findAll('tbody tr')).toHaveLength(10)
    expect(row(w, 'INBOX.Projects').find('.size').text()).toBe('')
    expect(stubs.toasts).toContainEqual({ message: coreMessages['error.MAIL_SERVER'], kind: 'error' })
  })
})

describe('folder display prefs', () => {
  const start = () => {
    const p = defaultPrefs()
    p.list.threadFolders = ['INBOX.Sent']
    p.list.columns = ['flags', 'from', 'subject']
    p.folders.collapsed = ['Old']
    p.folders.unseenNotify = 'inbox'
    return p
  }

  it('toggles threads per folder and keeps the rest of list', async () => {
    const { w, stubs } = setup({}, start())
    await flushPromises()
    const b = () => button(row(w, 'INBOX.Projects'), 'thread')
    expect(button(row(w, 'INBOX.Sent'), 'thread').attributes('data-pressed')).toBe('true')
    expect(b().attributes('data-pressed')).toBeUndefined()
    expect(b().attributes('data-title')).toBe('Show Projects as threads')
    await b().trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('list').threadFolders).toEqual(['INBOX.Sent', 'INBOX.Projects'])
    expect(stubs.$prefs.get('list').columns).toEqual(['flags', 'from', 'subject'])
    expect(b().attributes('data-pressed')).toBe('true')
    await button(row(w, 'INBOX.Sent'), 'thread').trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('list').threadFolders).toEqual(['INBOX.Projects'])
    expect(button(row(w, 'INBOX.Lists'), 'thread').exists()).toBe(false)
  })

  it('has no collapse toggle; the live folder list collapses folders', async () => {
    const { w } = setup({}, start())
    await flushPromises()
    expect(w.findAll('[data-icon="expand"]').length).toBe(0)
    expect(button(row(w, 'INBOX.Lists'), 'expand').exists()).toBe(false)
  })

  it('turns threads off for a folder that starts on', async () => {
    const { w, stubs } = setup({}, start())
    await flushPromises()
    await button(row(w, 'INBOX.Sent'), 'thread').trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('list').threadFolders).toEqual([])
    expect(stubs.$prefs.get('folders').collapsed).toEqual(['Old'])
    expect(button(row(w, 'INBOX.Sent'), 'thread').attributes('data-pressed')).toBeUndefined()
  })

  it('keeps quick changes to one section when saves are slow, as in core', async () => {
    const { w, stubs } = setup({}, start())
    // core updates $prefs.get only after the server saves.
    const set = stubs.$prefs.set.bind(stubs.$prefs)
    stubs.$prefs.set = (section, value) => new Promise(r => setTimeout(r, 5)).then(() => set(section, value))
    await flushPromises()
    await button(row(w, 'INBOX.Projects'), 'thread').trigger('click')
    await button(row(w, 'INBOX.Lists.IEEE'), 'thread').trigger('click')
    await new Promise(r => setTimeout(r, 40))
    await flushPromises()
    expect(stubs.$prefs.get('list').threadFolders).toEqual(['INBOX.Sent', 'INBOX.Projects', 'INBOX.Lists.IEEE'])
  })

  it('shows a toast when a toggle does not save', async () => {
    const { w, stubs } = setup({}, start())
    stubs.$prefs.set = () => Promise.reject(new Error('down'))
    await flushPromises()
    await button(row(w, 'INBOX.Projects'), 'thread').trigger('click')
    await flushPromises()
    expect(stubs.toasts.at(-1)).toEqual({ message: 'Could not save the setting.', kind: 'error' })
  })

  it('sets the unseen counts and keeps the rest of folders', async () => {
    const stubs = createPluginStubs({ reactive, prefs: start() })
    registerFolders(stubs)
    const w = mount(FoldersDisplaySettings, { global: { mocks: stubs.globals, stubs: kitStubs() } })
    const notify = w.find('select.unseen-notify')
    const type = w.find('select.unseen-type')
    expect(notify.attributes('data-label')).toBe('Show unseen counts for')
    expect(notify.element.value).toBe('inbox')
    expect(notify.findAll('option').map(o => o.text())).toEqual(['No folders', 'INBOX only', 'All folders'])
    expect(type.findAll('option').map(o => o.text())).toEqual(['Unseen only', 'Unseen and total'])
    await type.setValue('both')
    await flushPromises()
    expect(stubs.$prefs.get('folders')).toEqual({ collapsed: ['Old'], unseenNotify: 'inbox', unseenType: 'both' })
    await notify.setValue('none')
    await flushPromises()
    expect(stubs.$prefs.get('folders').unseenNotify).toBe('none')
    expect(w.find('select.unseen-type').attributes('data-disabled')).toBe('true')
  })

  it('shows the settings block at the top of the panel, above the table', async () => {
    const { w } = setup()
    await flushPromises()
    const settings = w.find('.folders-display').element
    expect(w.find('.folders-panel').element.firstElementChild).toBe(settings)
    expect(settings.compareDocumentPosition(w.find('table').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(w.find('select.unseen-notify').exists()).toBe(true)
  })
})

describe('/folders', () => {
  it('redirects to the Folders section of Options', () => {
    const stubs = createPluginStubs({ reactive })
    const replace = vi.fn()
    mount(RedirectPage, { global: { mocks: { ...stubs.globals, $router: { replace } }, stubs: kitStubs() } })
    expect(replace).toHaveBeenCalledWith('/options/folders')
  })
})
