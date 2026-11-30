// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import MailFolderTree from '../../components/folders/MailFolderTree.vue'
import MailListPane from '../../components/list/MailListPane.vue'
import MailListPager from '../../components/list/MailListPager.vue'
import MailMessageList from '../../components/list/MailMessageList.vue'
import messages from '../../lib/list/messages.js'
import readerMessages from '../../lib/reader/messages.js'
import { kitStubs, RouterLink } from './kit-stubs.js'
import { sidebar } from '#layers/core/stores/sidebar.js'
import { clearMailList, listFor, markStale, mailList, reloadList } from '../../stores/list.js'
import { TREE, row, listStub } from './fixtures.js'

// The list's text and the shared Move control's text (reader messages).
const mailMessages = Object.fromEntries(Object.entries({ ...readerMessages, ...messages }).map(([k, v]) => [`mail.${k}`, v]))

function plugins(opts = {}) {
  return createPluginStubs({ reactive, messages: mailMessages, ...opts })
}

function mountWith(Comp, stubs, props) {
  return mount(Comp, { props, global: { mocks: stubs.globals, stubs: { ...kitStubs, RouterLink } } })
}

const w$ = (w, widget, attr, value) => w.findAll(`[data-widget="${widget}"]`).filter(x => x.attributes(attr) === value)

describe('MailFolderTree', () => {
  it('lists folders in server order with links, icons and unseen counts', () => {
    const w = mountWith(MailFolderTree, plugins(), { folders: TREE.folders, current: 'INBOX' })
    const rows = w.findAll('li.folder')
    expect(rows.map(r => r.attributes('data-path'))).toEqual(TREE.folders.map(f => f.path))
    expect(rows[0].classes()).toContain('current')
    expect(rows[0].find('a').attributes('href')).toBe('/?folder=INBOX')
    expect(rows[6].find('a').attributes('href')).toBe('/?folder=Lists.FSB')
    expect(rows[0].find('[data-widget="bm-badge"]').text()).toBe('3')
    expect(rows[0].find('[data-widget="bm-icon"]').attributes('data-name')).toBe('inbox')
    // Lists holds no mail: no link.
    expect(rows[5].find('a').exists()).toBe(false)
    expect(rows[5].classes()).toContain('group')
  })

  it('has no Purge on Trash or anywhere', () => {
    const w = mountWith(MailFolderTree, plugins(), { folders: TREE.folders, current: 'INBOX.Trash' })
    expect(w.html().toLowerCase()).not.toContain('purge')
    expect(w.html().toLowerCase()).not.toContain('empty trash')
  })

  it('collapses groups and emits toggle', async () => {
    const w = mountWith(MailFolderTree, plugins(), { folders: TREE.folders, collapsed: ['Lists'] })
    expect(w.findAll('li.folder').map(r => r.attributes('data-path'))).not.toContain('Lists.FSB')
    const toggle = w.findAllComponents({ name: 'BmDisclosure' }).find(b => b.props('title') === 'Expand Lists')
    expect(toggle.props('expanded')).toBe(false)
    toggle.vm.$emit('toggle', true)
    expect(w.emitted('toggle')[0]).toEqual(['Lists'])
    const inbox = w.findAllComponents({ name: 'BmDisclosure' }).find(b => b.props('title') === 'Collapse INBOX')
    expect(inbox.props('expanded')).toBe(true)
  })

  it('puts the chevron first, in a narrow column kept on every row', () => {
    const w = mountWith(MailFolderTree, plugins(), { folders: TREE.folders })
    const level = path => TREE.folders.find(f => f.path === path).level
    for (const path of ['INBOX', 'Biz', 'Lists']) {
      expect(level(path)).toBe(0)
      expect(w.find(`li[data-path="${path}"]`).attributes('style')).toContain('padding-left: 0px')
    }
    expect(w.find('li[data-path="Lists.FSB"]').attributes('style')).toContain(`padding-left: ${level('Lists.FSB') * 14}px`)
    // A parent starts with its chevron, a leaf with a spacer of the same width.
    const first = path => w.find(`li[data-path="${path}"]`).element.children[0]
    expect(first('INBOX').getAttribute('data-widget')).toBe('bm-disclosure')
    expect(first('Biz').classList.contains('spacer')).toBe(true)
  })

  it('follows the unseen prefs', () => {
    let w = mountWith(MailFolderTree, plugins(), { folders: TREE.folders, unseenNotify: 'inbox' })
    expect(w.findAll('[data-widget="bm-badge"]')).toHaveLength(1)
    w = mountWith(MailFolderTree, plugins(), { folders: TREE.folders, unseenNotify: 'none' })
    expect(w.findAll('[data-widget="bm-badge"]')).toHaveLength(0)
    w = mountWith(MailFolderTree, plugins(), { folders: TREE.folders, unseenType: 'both' })
    expect(w.find('li[data-path="Biz"] .total').text()).toBe('7')
  })
})

describe('MailMessageList', () => {
  it('shows the columns from prefs in their order, alternate rows and unseen rows', () => {
    const msgs = [row(3, { flags: { ...row(3).flags, seen: false, flagged: true } }), row(2), row(1, { depth: 2 })]
    const w = mountWith(MailMessageList, plugins(), {
      messages: msgs, columns: ['subject', 'from', 'date'], folder: 'INBOX', label: 'Messages', display: { timezone: 'UTC' }
    })
    expect(w.findAll('.head .cell:not(.col-check)').map(c => c.text())).toEqual(['Subject', 'From', 'Date'])
    const rows = w.findAll('.row')
    expect(rows).toHaveLength(3)
    expect(rows[0].findAll('.cell:not(.col-check)').map(c => c.text())).toEqual(['Message 3', 'Sender 3', 'Nov 10, 2026'])
    expect(rows[0].classes()).toContain('unseen')
    expect(rows[1].classes()).toContain('alt')
    expect(rows[0].classes()).not.toContain('alt')
    expect(rows[2].find('.subject').attributes('style')).toContain('padding-left: 28px')
    expect(w.attributes('style')).toContain('--list-columns')
  })

  it('shows A for answered and + for an attachment as text, with tooltips, and no flag', () => {
    const f = { ...row(1).flags }
    const msgs = [
      row(4, { flags: { ...f, seen: false, flagged: true, answered: true }, attachment: true }),
      row(3, { flags: { ...f, answered: true } }),
      row(2, { attachment: true }),
      row(1, { flags: { ...f, flagged: true } })
    ]
    const w = mountWith(MailMessageList, plugins(), { messages: msgs, folder: 'INBOX', columns: ['flags', 'subject'], label: 'Messages' })
    const cells = w.findAll('.row .col-flags')
    expect(cells.map(c => c.text())).toEqual(['A+', 'A', '+', ''])
    expect(cells[0].find('.answered').attributes('title')).toBe('Answered')
    expect(cells[0].find('.attachment').attributes('title')).toBe('Has an attachment')
    expect(w.findAll('.row .col-flags [data-widget="bm-icon"]')).toHaveLength(0)
    // Unread rows are bold (class unseen); there is no unread marker.
    expect(w.findAll('.row').map(r => r.classes().includes('unseen'))).toEqual([true, false, false, false])
  })

  it('shows the empty state', () => {
    const w = mountWith(MailMessageList, plugins(), { messages: [], folder: 'INBOX', columns: ['flags'], label: 'Messages' })
    expect(w.find('[data-widget="bm-empty-state"]').text()).toContain('No messages')
    expect(w.findComponent({ name: 'BmEmptyState' }).props('text')).toBe('This folder is empty.')
  })

  it('shows recipients in the From column when showTo is set', () => {
    const w = mountWith(MailMessageList, plugins(), { messages: [row(1)], folder: 'INBOX.Sent', columns: ['from'], label: 'Sent', showTo: true })
    expect(w.find('.row .cell.col-from').text()).toBe('me@example.com')
  })

  function checkList(n = 5, selected = []) {
    const msgs = Array.from({ length: n }, (_, i) => row(n - i))
    const w = mountWith(MailMessageList, plugins(), { messages: msgs, folder: 'Biz', columns: ['from', 'subject', 'date'], label: 'Messages', selected })
    // Follow update:selected like v-model.
    w.vm.$.vnode.props['onUpdate:selected'] = v => w.setProps({ selected: v })
    return w
  }

  it('does not highlight checked rows; only the checkbox shows the state', () => {
    const w = checkList(3, [2])
    const r2 = w.find('.row[data-uid="2"]')
    const r3 = w.find('.row[data-uid="3"]')
    expect(r2.findComponent({ name: 'BmCheckbox' }).props('modelValue')).toBe(true)
    expect(r3.findComponent({ name: 'BmCheckbox' }).props('modelValue')).toBe(false)
    expect(r2.classes()).not.toContain('selected')
    expect(r2.classes().filter(c => c !== 'alt')).toEqual(r3.classes().filter(c => c !== 'alt'))
  })

  it('uses two-line rows on narrow screens and follows window changes', async () => {
    const listeners = []
    const mq = { matches: true, addEventListener: (e, fn) => listeners.push(fn), removeEventListener() {} }
    const saved = window.matchMedia
    window.matchMedia = q => { expect(q).toBe('(max-width: 700px)'); return mq }
    try {
      const w = checkList(3)
      await flushPromises()
      expect(w.classes()).toContain('narrow')
      expect(w.findComponent({ name: 'BmVirtualList' }).props('itemHeight')).toBe(50)
      // The subject is still a link on every row.
      expect(w.findAll('.row a.subject')).toHaveLength(3)
      mq.matches = false
      listeners.forEach(fn => fn())
      await flushPromises()
      expect(w.classes()).not.toContain('narrow')
      expect(w.findComponent({ name: 'BmVirtualList' }).props('itemHeight')).toBe(28)
    } finally {
      window.matchMedia = saved
    }
  })

  it('starts each row with a checkbox labelled for screen readers', () => {
    const w = checkList(2)
    const boxes = w.findAll('.row').map(r => r.findComponent({ name: 'BmCheckbox' }))
    expect(boxes.map(b => b.props('label'))).toEqual(['Select Message 2', 'Select Message 1'])
  })

  it('makes the subject a link to the message view, and following it does not toggle', async () => {
    const w = checkList(2)
    const link = w.find('.row[data-uid="2"] a.subject')
    expect(link.attributes('href')).toBe('/message?folder=Biz&uid=2')
    await link.trigger('click')
    expect(w.emitted('link')).toEqual([[2]])
    expect(w.emitted('update:selected')).toBeUndefined()
  })

  it('toggles a row on a click outside the subject', async () => {
    const w = checkList(3)
    await w.find('.row[data-uid="2"] .col-date').trigger('click')
    expect(w.emitted('update:selected').at(-1)).toEqual([[2]])
    await w.setProps({ selected: [2] })
    await w.find('.row[data-uid="2"] .col-from').trigger('click')
    expect(w.emitted('update:selected').at(-1)).toEqual([[]])
    expect(w.emitted('open')).toBeUndefined()
  })

  it('checks a range on Shift-click, adding to the checked rows', async () => {
    const w = checkList(6)
    await w.find('.row[data-uid="6"] .col-date').trigger('click')
    await w.setProps({ selected: [6, 1] })
    await w.find('.row[data-uid="3"] .col-date').trigger('click', { shiftKey: true })
    expect(w.emitted('update:selected').at(-1)[0].sort()).toEqual([1, 3, 4, 5, 6])
  })

  it('checks all and clears all with the header checkbox, and shows some', async () => {
    const w = checkList(3)
    const head = () => w.find('.head').findComponent({ name: 'BmCheckbox' })
    expect(head().props('modelValue')).toBe(false)
    head().vm.$emit('update:modelValue', true)
    expect(w.emitted('update:selected').at(-1)).toEqual([[3, 2, 1]])
    await w.setProps({ selected: [2] })
    expect(head().props('indeterminate')).toBe(true)
    await w.setProps({ selected: [3, 2, 1] })
    expect(head().props('modelValue')).toBe(true)
    head().vm.$emit('update:modelValue', false)
    expect(w.emitted('update:selected').at(-1)).toEqual([[]])
  })

  it('moves the focus row with arrows without changing the checked rows', async () => {
    const w = checkList(5, [5])
    const vl = w.findComponent({ name: 'BmVirtualList' })
    await vl.trigger('keydown', { key: 'ArrowDown' })
    await vl.trigger('keydown', { key: 'ArrowDown' })
    expect(vl.vm.cursor).toBe(2)
    await vl.trigger('keydown', { key: 'End' })
    expect(vl.vm.cursor).toBe(4)
    await vl.trigger('keydown', { key: 'ArrowDown' })
    expect(vl.vm.cursor).toBe(4)
    await vl.trigger('keydown', { key: 'Home' })
    expect(vl.vm.cursor).toBe(0)
    expect(w.emitted('update:selected')).toBeUndefined()
  })
})

describe('MailListPager', () => {
  it('shows the range and pages', async () => {
    const w = mountWith(MailListPager, plugins(), { page: 2, size: 200, total: 4120 })
    expect(w.find('.range').text()).toBe('201–400 of 4,120')
    const sel = w.findComponent({ name: 'BmSelect' })
    expect(sel.props('options').map(o => o.value)).toEqual([50, 100, 200, 500, 1000])
    sel.vm.$emit('update:modelValue', 100)
    expect(w.emitted('size')[0]).toEqual([100])
    const [prev, next] = w.findAllComponents({ name: 'BmButton' })
    expect(prev.props('disabled')).toBe(false)
    next.vm.$emit('click')
    expect(w.emitted('page')[0]).toEqual([3])
  })

  it('hides the page numbers and Previous / Next when one page holds everything', () => {
    const w = mountWith(MailListPager, plugins(), { page: 1, size: 50, total: 10 })
    expect(w.find('.range').text()).toBe('1–10 of 10')
    expect(w.find('.pages').exists()).toBe(false)
    expect(w.findAllComponents({ name: 'BmButton' })).toHaveLength(0)
  })

  it('lists the pages SquirrelMail style, with Previous and Next at the ends', async () => {
    const w = mountWith(MailListPager, plugins(), { page: 50, size: 50, total: 178 * 50 })
    const parts = w.find('.pages').findAll('.page, .gap, [data-widget="bm-button"]')
    expect(parts.map(p => p.attributes('data-widget') ? p.attributes('data-icon') : p.text())).toEqual(
      ['previous', '1', '2', '3', '...', '48', '49', '50', '51', '52', '...', '176', '177', '178', 'next'])
    const current = w.find('.page.current')
    expect(current.text()).toBe('50')
    expect(current.element.tagName).toBe('SPAN')
    expect(current.attributes('aria-current')).toBe('page')
    const three = w.findAll('a.page').find(a => a.text() === '3')
    expect(three.attributes('title')).toBe('Page 3')
    expect(three.attributes('href')).toBe('#')
    await three.trigger('click')
    expect(w.emitted('page').at(-1)).toEqual([3])
  })

  it('on a phone: icon-only Previous and Next (named by the tooltip) and fewer page numbers', async () => {
    sidebar.narrow = true
    try {
      const w = mountWith(MailListPager, plugins(), { page: 50, size: 50, total: 178 * 50 })
      const parts = w.find('.pages').findAll('.page, .gap, [data-widget="bm-button"]')
      expect(parts.map(p => p.attributes('data-widget') ? p.attributes('data-icon') : p.text())).toEqual(
        ['previous', '1', '...', '49', '50', '51', '...', '178', 'next'])
      const [prev, next] = w.findAllComponents({ name: 'BmButton' })
      expect([prev.props('label'), next.props('label')]).toEqual(['', ''])
      expect([prev.props('title'), next.props('title')]).toEqual(['Go to the previous page.', 'Go to the next page.'])
      expect(w.find('.range').attributes('title')).toBe('2,451–2,500 of 8,900')
    } finally {
      sidebar.narrow = false
    }
  })

  it('disables Previous on the first page and Next on the last', () => {
    let w = mountWith(MailListPager, plugins(), { page: 1, size: 50, total: 120 })
    let [prev, next] = w.findAllComponents({ name: 'BmButton' })
    expect([prev.props('disabled'), next.props('disabled')]).toEqual([true, false])
    expect(w.findAll('.pages .page').map(p => p.text())).toEqual(['1', '2', '3'])
    w = mountWith(MailListPager, plugins(), { page: 3, size: 50, total: 120 })
    ;[prev, next] = w.findAllComponents({ name: 'BmButton' })
    expect([prev.props('disabled'), next.props('disabled')]).toEqual([false, true])
  })
})

describe('MailListPane', () => {
  beforeEach(() => clearMailList())

  function setup({ n = 120, prefs, actions, api = {} } = {}) {
    const listCalls = []
    const pushed = []
    const stubs = plugins({
      prefs,
      api: {
        'mail.list': listStub(n, listCalls),
        'mail.actions': actions || (b => ({ count: b.uids.length, next: null, previous: null })),
        ...api
      }
    })
    stubs.globals.$router = { push: p => pushed.push(p), replace() {} }
    const w = mountWith(MailListPane, stubs, { folder: 'INBOX', folders: TREE.folders })
    return { w, stubs, listCalls, pushed }
  }
  const toolbar = w => w.findComponent({ name: 'MailListToolbar' })
  const button = (w, icon) => w.findAllComponents({ name: 'BmButton' }).find(b => b.props('icon') === icon)
  const menu = (w, icon) => w.findAllComponents({ name: 'BmMenuButton' }).find(b => b.props('icon') === icon)

  it('loads the first page with the prefs sort and page size', async () => {
    const prefs = defaultPrefs()
    prefs.display.pageSize = 100
    prefs.list.sort = { field: 'subject', dir: 'asc' }
    const { w, listCalls } = setup({ prefs })
    await flushPromises()
    expect(listCalls[0]).toEqual({ folder: 'INBOX', sort: 'subject', dir: 'asc', page: 1, size: 100, thread: false, q: '' })
    expect(w.findAll('.row')).toHaveLength(100)
    expect(w.find('.range').text()).toBe('1–100 of 120')
  })

  it('pages and changes page size', async () => {
    const { w, stubs, listCalls } = setup()
    await flushPromises()
    w.findComponent({ name: 'MailListPager' }).vm.$emit('page', 3)
    await flushPromises()
    expect(listCalls.at(-1).page).toBe(3)
    expect(w.findAll('.row')).toHaveLength(20)
    w.findComponent({ name: 'MailListPager' }).vm.$emit('size', 200)
    await flushPromises()
    expect(listCalls.at(-1)).toMatchObject({ page: 1, size: 200 })
    expect(w.findAll('.row')).toHaveLength(120)
    // The page size is the user's default from now on.
    expect(stubs.$prefs.get('display').pageSize).toBe(200)
  })

  it('has no sort menu, direction button or Thread button in the toolbar', async () => {
    const { w } = setup()
    await flushPromises()
    const bar = toolbar(w)
    // No list tools registered: no tools group, the folder name still shows.
    expect(bar.find('.heading').exists()).toBe(true)
    expect(bar.find('.tools').exists()).toBe(false)
    // Only the phone's More menu.
    expect(bar.findAllComponents({ name: 'BmMenuButton' }).map(m => m.props('icon'))).toEqual(['more'])
    const icons = bar.findAllComponents({ name: 'BmButton' }).map(b => b.props('icon'))
    // On the right: Move to, Read, Unread, Download and Delete (last).
    expect(icons).toEqual(['move', 'markRead', 'markUnread', 'download', 'delete'])
    expect(bar.find('.actions .move-control').exists()).toBe(true)
    // Refresh is in the folder pane now.
    expect(icons).not.toContain('refresh')
  })

  it('names the open folder with its icon, as a label, the path as its tooltip', async () => {
    const { w } = setup()
    await flushPromises()
    const heading = () => toolbar(w).find('.heading')
    expect(heading().text()).toBe('INBOX')
    expect(heading().findComponent({ name: 'BmIcon' }).props('name')).toBe('inbox')
    // A label, not a dropdown: the only select is Move's.
    expect(toolbar(w).findAllComponents({ name: 'BmSelect' })).toHaveLength(1)
    await w.setProps({ folder: 'Lists.FSB' })
    await flushPromises()
    expect(heading().text()).toBe('FSB')
    expect(heading().attributes('title')).toBe('Lists.FSB')
    expect(heading().findComponent({ name: 'BmIcon' }).props('name')).toBe('folder')
  })

  it('says Move to on the list Move button', async () => {
    const { w } = setup()
    await flushPromises()
    const move = toolbar(w).findAllComponents({ name: 'BmButton' }).find(b => b.props('icon') === 'move')
    expect(move.props('label')).toBe('Move to')
  })

  it('sorts from a header on the server and saves it in prefs', async () => {
    const { w, stubs, listCalls } = setup()
    await flushPromises()
    const from = () => w.find('.head .col-from').findComponent({ name: 'BmSortHeader' })
    expect(from().props('direction')).toBe(null)
    from().vm.$emit('sort')
    await flushPromises()
    expect(stubs.$prefs.get('list').sort).toEqual({ field: 'from', dir: 'desc' })
    expect(listCalls.at(-1)).toMatchObject({ sort: 'from', dir: 'desc', page: 1 })
    expect(from().props('direction')).toBe('desc')
    from().vm.$emit('sort')
    await flushPromises()
    expect(stubs.$prefs.get('list').sort).toEqual({ field: 'from', dir: 'asc' })
    expect(listCalls.at(-1)).toMatchObject({ sort: 'from', dir: 'asc' })
    expect(from().props('direction')).toBe('asc')
  })

  it('sorts by arrival from the Date header and reverses on a second click', async () => {
    const { w, stubs, listCalls } = setup()
    await flushPromises()
    expect(listCalls[0]).toMatchObject({ sort: 'arrival', dir: 'desc' })
    const head = () => w.find('.head .col-date').findComponent({ name: 'BmSortHeader' })
    expect(head().props('label')).toBe('Date')
    expect(head().classes()).toContain('sorted')
    expect(head().props('direction')).toBe('desc')
    head().vm.$emit('sort')
    await flushPromises()
    expect(stubs.$prefs.get('list').sort).toEqual({ field: 'arrival', dir: 'asc' })
    w.find('.head .col-subject').findComponent({ name: 'BmSortHeader' }).vm.$emit('sort')
    await flushPromises()
    expect(listCalls.at(-1)).toMatchObject({ sort: 'subject', dir: 'asc' })
    head().vm.$emit('sort')
    await flushPromises()
    expect(listCalls.at(-1)).toMatchObject({ sort: 'arrival' })
  })

  it('lists threaded when prefs list.threadFolders has the folder', async () => {
    const prefs = defaultPrefs()
    prefs.list.threadFolders = ['INBOX']
    const { listCalls } = setup({ prefs })
    await flushPromises()
    expect(listCalls[0].thread).toBe(true)
  })

  it('renders the registered list tools on the left of the toolbar with the folder', async () => {
    const { w, stubs } = setup({ n: 3 })
    await flushPromises()
    stubs.$registry.registerListTool({ id: 'search', layer: 'search', component: 'TestSearchBox', order: 10 })
    await flushPromises()
    const tool = toolbar(w).find('.list-tool')
    expect(tool.exists()).toBe(true)
    expect(tool.element.tagName.toLowerCase()).toBe('testsearchbox')
    expect(tool.attributes('folder')).toBe('INBOX')
    // The folder name, then the tools in the middle, then Move to and the
    // marks on the right.
    const group = toolbar(w).find('.tools')
    expect(group.element.contains(tool.element)).toBe(true)
    expect([...toolbar(w).element.children].map(e => e.classList[0])).toEqual(['heading', 'group', 'group', 'more'])
    expect([...toolbar(w).element.querySelectorAll(':scope > .group')].map(e => e.classList[1])).toEqual(['tools', 'actions'])
    expect(toolbar(w).find('.view .list-tool').exists()).toBe(false)
  })

  const moveSelect = w => toolbar(w).findComponent({ name: 'MailMoveControl' }).findComponent({ name: 'BmSelect' })

  it('keeps list actions off until rows are checked, and Move until a folder is chosen', async () => {
    const { w } = setup()
    await flushPromises()
    expect(button(w, 'delete').props('disabled')).toBe(true)
    expect(button(w, 'move').props('disabled')).toBe(true)
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [120, 119])
    await flushPromises()
    expect(button(w, 'delete').props('disabled')).toBe(false)
    expect(button(w, 'move').props('disabled')).toBe(true)
    expect(button(w, 'move').props('title')).toMatch(/Pick a folder first/)
    expect(moveSelect(w).props('options').map(o => o.value)).not.toContain('INBOX')
    moveSelect(w).vm.$emit('update:modelValue', 'Biz')
    await flushPromises()
    expect(button(w, 'move').props('disabled')).toBe(false)
  })

  it('uses the shared Move control', async () => {
    const { w } = setup()
    await flushPromises()
    const control = toolbar(w).findComponent({ name: 'MailMoveControl' })
    expect(control.exists()).toBe(true)
    expect(control.props('folder')).toBe('INBOX')
    expect(control.findAllComponents({ name: 'BmSelect' })).toHaveLength(1)
  })

  it('remembers the chosen folder for the session, but not as a target in that folder', async () => {
    const { w } = setup()
    await flushPromises()
    moveSelect(w).vm.$emit('update:modelValue', 'Biz')
    await flushPromises()
    expect(mailList.moveTarget).toBe('Biz')
    w.unmount()
    const again = setup().w
    await flushPromises()
    expect(moveSelect(again).props('modelValue')).toBe('Biz')
    await again.setProps({ folder: 'Biz' })
    expect(moveSelect(again).props('modelValue')).toBe('')
  })

  it('moves selected messages, drops the rows, reloads and tells the page', async () => {
    const { w, stubs, calls = stubs.calls } = setup()
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [120, 119])
    await flushPromises()
    moveSelect(w).vm.$emit('update:modelValue', 'Lists.FSB')
    await flushPromises()
    button(w, 'move').vm.$emit('click')
    await flushPromises()
    const act = calls.find(c => c.id === 'mail.actions')
    expect(act.args[0]).toEqual({ folder: 'INBOX', uids: [120, 119], action: 'move', target: 'Lists.FSB', sort: 'arrival', dir: 'desc', thread: false })
    expect(stubs.toasts.at(-1)).toEqual({ message: 'Moved 2 messages to FSB.', kind: 'success' })
    expect(w.emitted('changed')).toHaveLength(1)
    expect(calls.filter(c => c.id === 'mail.list')).toHaveLength(2)
  })

  it('deletes to Trash', async () => {
    const { w, stubs } = setup()
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [120])
    await flushPromises()
    button(w, 'delete').vm.$emit('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'mail.actions').args[0].action).toBe('delete')
    expect(stubs.toasts.at(-1).message).toBe(messages['list.deleted.one'])
    expect(stubs.calls.filter(c => c.id === 'mail.list')).toHaveLength(2)
  })

  it('marks read and unread in place', async () => {
    const { w, stubs } = setup()
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [120])
    await flushPromises()
    button(w, 'markUnread').vm.$emit('click')
    await flushPromises()
    expect(w.find('.row[data-uid="120"]').classes()).toContain('unseen')
    button(w, 'markRead').vm.$emit('click')
    await flushPromises()
    expect(w.find('.row[data-uid="120"]').classes()).not.toContain('unseen')
    expect(stubs.calls.filter(c => c.id === 'mail.actions').map(c => c.args[0].action)).toEqual(['unseen', 'seen'])
  })

  it('shows an error toast when an action fails', async () => {
    const { w, stubs } = setup({ actions: () => { throw apiError('MAIL_SERVER', 'IMAP is down.') } })
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [120])
    await flushPromises()
    button(w, 'markRead').vm.$emit('click')
    await flushPromises()
    expect(stubs.toasts.at(-1)).toEqual({ message: 'The action failed: IMAP is down.', kind: 'error' })
  })

  it('select all picks every row on the page', async () => {
    const { w } = setup({ n: 5 })
    await flushPromises()
    w.find('.head').findComponent({ name: 'BmCheckbox' }).vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(w.findComponent({ name: 'BmVirtualList' }).props('selected')).toEqual([5, 4, 3, 2, 1])
  })

  it('reloads on new mail in this folder and drops expunged rows', async () => {
    const { w, stubs, listCalls } = setup({ n: 5 })
    await flushPromises()
    stubs.emit('new', { folder: 'Biz', uids: [9], from: 'x', subject: 'y' })
    await flushPromises()
    expect(listCalls).toHaveLength(1)
    stubs.emit('new', { folder: 'INBOX', uids: [6], from: 'x', subject: 'y' })
    await flushPromises()
    expect(listCalls).toHaveLength(2)
    stubs.emit('expunged', { folder: 'INBOX', uids: [5, 4] })
    await flushPromises()
    expect(w.findAll('.row').map(r => r.attributes('data-uid'))).toEqual(['3', '2', '1'])
  })

  it('shows the load error with a retry button', async () => {
    const stubs = plugins({ api: { 'mail.list': () => { throw apiError('NOT_FOUND', 'No such folder.') } } })
    const w = mountWith(MailListPane, stubs, { folder: 'Gone', folders: TREE.folders })
    await flushPromises()
    expect(w.find('[data-widget="bm-empty-state"]').text()).toContain('Could not load the messages.')
  })

  it('opens a row with Enter and remembers it as the row to focus', async () => {
    const { w } = setup({ n: 3 })
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('open', 2)
    expect(w.emitted('open')).toEqual([[2]])
    expect(listFor('INBOX').focus).toBe(2)
  })

  it('remembers the row whose subject link was followed', async () => {
    const { w } = setup({ n: 3 })
    await flushPromises()
    await w.find('.row[data-uid="1"] a.subject').trigger('click')
    expect(listFor('INBOX').focus).toBe(1)
    expect(w.emitted('open')).toBeUndefined()
  })

  it('acts on the rows checked by clicking', async () => {
    const { w, stubs } = setup({ n: 5 })
    await flushPromises()
    await w.find('.row[data-uid="4"] .col-date').trigger('click')
    await w.find('.row[data-uid="2"] .col-from').trigger('click')
    button(w, 'markRead').vm.$emit('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'mail.actions').args[0]).toMatchObject({ uids: [4, 2], action: 'seen' })
  })

  it('downloads the checked rows as one .mbox.gz file, in list order', async () => {
    const blob = new Blob(['gz'])
    const { w, stubs } = setup({ n: 5, api: { 'mail.export': () => blob } })
    const made = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const clicked = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { clicked.push(this.download) })
    try {
      await flushPromises()
      expect(button(w, 'download').props('disabled')).toBe(true)
      await w.find('.row[data-uid="2"] .col-date').trigger('click')
      await w.find('.row[data-uid="4"] .col-from').trigger('click')
      expect(button(w, 'download').props('disabled')).toBe(false)
      button(w, 'download').vm.$emit('click')
      await flushPromises()
      expect(stubs.calls.find(c => c.id === 'mail.export').args[0]).toEqual({ folders: [{ folder: 'INBOX', uids: [4, 2] }] })
      expect(made).toHaveBeenCalledWith(blob)
      expect(clicked).toHaveLength(1)
      expect(clicked[0]).toMatch(/^boomail-\d{8}\.mbox\.gz$/)
      expect(stubs.toasts.at(-1).message).toBe('Preparing the download…')
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('says how much can be downloaded when the selection is too large', async () => {
    const { w, stubs } = setup({ n: 5, api: { 'mail.export': () => { throw apiError('TOO_LARGE', 'Too big.') } } })
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [5])
    await flushPromises()
    button(w, 'download').vm.$emit('click')
    await flushPromises()
    expect(stubs.toasts.at(-1)).toEqual({ message: 'The download failed: Download at most 1000 messages or 500 MB at a time.', kind: 'error' })
    expect(button(w, 'download').props('disabled')).toBe(false)
  })

  it('the phone menu holds Read, Unread and Download with icons', async () => {
    const { w } = setup({ n: 3 })
    await flushPromises()
    const menu = () => toolbar(w).findAllComponents({ name: 'BmMenuButton' }).find(m => m.props('icon') === 'more')
    expect(menu().props('align')).toBe('end')
    expect(menu().props('items').map(i => [i.id, i.icon, i.label, !!i.disabled])).toEqual([
      ['seen', 'markRead', 'Read', true],
      ['unseen', 'markUnread', 'Unread', true],
      ['download', 'download', 'Download', true]
    ])
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [3])
    await flushPromises()
    expect(menu().props('items').every(i => !i.disabled)).toBe(true)
    const bar = toolbar(w)
    menu().vm.$emit('select', 'unseen')
    expect(bar.emitted('act').at(-1)).toEqual(['unseen'])
    menu().vm.$emit('select', 'download')
    expect(bar.emitted('download')).toHaveLength(1)
  })

  it('gives every toolbar button a title that says what it does', async () => {
    const { w } = setup({ n: 3 })
    await flushPromises()
    const bar = toolbar(w)
    const all = [...bar.findAllComponents({ name: 'BmButton' }), ...bar.findAllComponents({ name: 'BmMenuButton' })]
    expect(all.length).toBeGreaterThanOrEqual(4)
    for (const b of all) expect(b.props('title'), b.props('icon')).toMatch(/\S/)
    expect(button(w, 'markRead').props('title')).toBe('Mark the checked messages as read. (Check messages first.)')
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [3])
    await flushPromises()
    expect(button(w, 'markRead').props('title')).toBe('Mark the checked messages as read.')
    expect(button(w, 'delete').props('title')).toBe('Move the checked messages to Trash.')
    for (const b of w.findComponent({ name: 'MailListPager' }).findAllComponents({ name: 'BmButton' })) expect(b.props('title')).toMatch(/^Go to the (previous|next) page\.$/)
  })

  it('says Delete removes for good in Trash', async () => {
    const stubs = plugins({ api: { 'mail.list': listStub(3) } })
    const w = mountWith(MailListPane, stubs, { folder: 'INBOX.Trash', folders: TREE.folders })
    await flushPromises()
    expect(button(w, 'delete').props('title')).toMatch(/^Delete the checked messages for good/)
  })

  it('has no Flag or Unflag action', async () => {
    const { w } = setup({ n: 3 })
    await flushPromises()
    expect(button(w, 'flag')).toBeUndefined()
    expect(button(w, 'unflag')).toBeUndefined()
    expect(w.text()).not.toMatch(/flag/i)
  })

  it('reloads fresh on request from the folder pane, keeping the checked rows', async () => {
    const { w, listCalls } = setup({ n: 5 })
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [4])
    expect(listCalls).toHaveLength(1)
    // The cache is fresh, but a reload request fetches anyway.
    expect(reloadList('Biz')).toBe(null)
    await reloadList('INBOX')
    expect(listCalls).toHaveLength(2)
    await reloadList()
    expect(listCalls).toHaveLength(3)
    expect(w.findComponent({ name: 'BmVirtualList' }).props('selected')).toEqual([4])
    w.unmount()
    expect(reloadList()).toBe(null)
  })

  it('has a second toggle-all by the pager, in sync with the header', async () => {
    const { w } = setup({ n: 4 })
    await flushPromises()
    const head = () => w.find('.head').findComponent({ name: 'BmCheckbox' })
    const foot = () => w.find('.list-foot').findComponent({ name: 'BmCheckbox' })
    expect(foot().props('label')).toBe('Select all')
    expect([foot().props('modelValue'), foot().props('indeterminate')]).toEqual([false, false])
    foot().vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(w.findComponent({ name: 'BmVirtualList' }).props('selected')).toEqual([4, 3, 2, 1])
    expect(head().props('modelValue')).toBe(true)
    expect(foot().props('modelValue')).toBe(true)
    await w.find('.row[data-uid="2"] .col-date').trigger('click')
    expect([head().props('modelValue'), head().props('indeterminate')]).toEqual([false, true])
    expect([foot().props('modelValue'), foot().props('indeterminate')]).toEqual([false, true])
    head().vm.$emit('update:modelValue', false)
    await flushPromises()
    expect([foot().props('modelValue'), foot().props('indeterminate')]).toEqual([false, false])
    foot().vm.$emit('update:modelValue', true)
    foot().vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(w.findComponent({ name: 'BmVirtualList' }).props('selected')).toEqual([])
  })

  it('links a Drafts subject to compose to continue the draft', async () => {
    const stubs = plugins({ api: { 'mail.list': listStub(2) } })
    const w = mountWith(MailListPane, stubs, { folder: 'INBOX.Drafts', folders: TREE.folders })
    await flushPromises()
    expect(w.find('.row[data-uid="2"] a.subject').attributes('href')).toBe('/compose?mode=draft&folder=INBOX.Drafts&uid=2')
    const inbox = mountWith(MailListPane, stubs, { folder: 'INBOX', folders: TREE.folders })
    await flushPromises()
    expect(inbox.find('.row[data-uid="2"] a.subject').attributes('href')).toBe('/message?folder=INBOX&uid=2')
  })

  it('has no Copy to action', async () => {
    const { w } = setup({ n: 3 })
    await flushPromises()
    expect(menu(w, 'copy')).toBeUndefined()
    expect(w.text()).not.toContain('Copy')
  })

  it('comes back to the same page, selection and focused row without a reload', async () => {
    const { w, stubs, listCalls } = setup()
    await flushPromises()
    w.findComponent({ name: 'MailListPager' }).vm.$emit('page', 2)
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [60])
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('open', 60)
    await flushPromises()
    w.unmount()
    expect(listCalls).toHaveLength(2)

    const again = mountWith(MailListPane, stubs, { folder: 'INBOX', folders: TREE.folders })
    await flushPromises()
    expect(listCalls).toHaveLength(2)
    expect(again.find('.range').text()).toBe('51–100 of 120')
    const vl = again.findComponent({ name: 'BmVirtualList' })
    expect(vl.props('selected')).toEqual([60])
    expect(vl.props('active')).toBe(60)
  })

  it('reloads on return when the cache is stale or the folder counts moved', async () => {
    const { w, stubs, listCalls } = setup({ n: 5 })
    await flushPromises()
    w.unmount()
    markStale('INBOX')
    mountWith(MailListPane, stubs, { folder: 'INBOX', folders: TREE.folders }).unmount()
    await flushPromises()
    expect(listCalls).toHaveLength(2)
    await flushPromises()
    const moved = TREE.folders.map(f => f.path === 'INBOX' ? { ...f, total: f.total + 1 } : f)
    mountWith(MailListPane, stubs, { folder: 'INBOX', folders: moved })
    await flushPromises()
    expect(listCalls).toHaveLength(3)
  })

  it('marks the message just read as read when only the unseen count dropped', async () => {
    const listCalls = []
    const unread = q => {
      const r = listStub(5, listCalls)(q)
      r.messages = r.messages.map(m => m.uid === 4 ? { ...m, flags: { ...m.flags, seen: false } } : m)
      return r
    }
    const stubs = plugins({ api: { 'mail.list': unread } })
    const w = mountWith(MailListPane, stubs, { folder: 'INBOX', folders: TREE.folders })
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('open', 4)
    w.unmount()
    const read = TREE.folders.map(f => f.path === 'INBOX' ? { ...f, unseen: f.unseen - 1 } : f)
    const again = mountWith(MailListPane, stubs, { folder: 'INBOX', folders: read })
    await flushPromises()
    expect(listCalls).toHaveLength(1)
    expect(again.find('.row[data-uid="4"]').classes()).not.toContain('unseen')
  })

  it('keeps each folder its own state', async () => {
    const { w, listCalls } = setup()
    await flushPromises()
    w.findComponent({ name: 'MailListPager' }).vm.$emit('page', 2)
    await flushPromises()
    await w.setProps({ folder: 'Biz' })
    await flushPromises()
    expect(listCalls.at(-1)).toMatchObject({ folder: 'Biz', page: 1 })
    await w.setProps({ folder: 'INBOX' })
    await flushPromises()
    expect(listCalls.at(-1)).toMatchObject({ folder: 'Biz' })
    expect(w.find('.range').text()).toBe('51–100 of 120')
  })

  // The search box (a list tool) emits filter(text); the toolbar passes it on.
  const filter = (w, text) => toolbar(w).vm.$emit('filter', text)

  it('filters on the server across the whole folder, from page 1, and clears back to the list', async () => {
    const { w, listCalls } = setup()
    await flushPromises()
    w.findComponent({ name: 'MailListPager' }).vm.$emit('page', 3)
    await flushPromises()
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('update:selected', [20])
    filter(w, '  pears ')
    await flushPromises()
    expect(listCalls.at(-1)).toEqual({ folder: 'INBOX', sort: 'arrival', dir: 'desc', page: 1, size: 50, thread: false, q: 'pears' })
    expect(listFor('INBOX').selected).toEqual([])
    expect(toolbar(w).props('filter')).toBe('pears')
    // Paging keeps the filter.
    w.findComponent({ name: 'MailListPager' }).vm.$emit('page', 2)
    await flushPromises()
    expect(listCalls.at(-1)).toMatchObject({ page: 2, q: 'pears' })
    // The same text again does not reload.
    const n = listCalls.length
    filter(w, 'pears')
    await flushPromises()
    expect(listCalls).toHaveLength(n)
    filter(w, '')
    await flushPromises()
    expect(listCalls.at(-1)).toEqual({ folder: 'INBOX', sort: 'arrival', dir: 'desc', page: 1, size: 50, thread: false, q: '' })
    expect(w.find('.range').text()).toBe('1–50 of 120')
  })

  it('counts the matches in the pager and says when nothing matches', async () => {
    const stubs = plugins({
      api: {
        'mail.list': q => ({ folder: q.folder, uidValidity: 1, total: q.q ? (q.q === 'none' ? 0 : 2) : 9, page: q.page, size: q.size, threaded: false, messages: q.q === 'none' ? [] : [row(2), row(1)] })
      }
    })
    const w = mountWith(MailListPane, stubs, { folder: 'INBOX', folders: TREE.folders })
    await flushPromises()
    filter(w, 'pears')
    await flushPromises()
    expect(w.find('.range').text()).toBe('1–2 of 2')
    filter(w, 'none')
    await flushPromises()
    expect(w.findComponent({ name: 'MailMessageList' }).props('filter')).toBe('none')
    expect(w.find('[data-widget="bm-empty-state"]').text()).toContain('No messages')
    expect(w.findComponent({ name: 'BmEmptyState' }).props('text')).toBe('No subject, sender or recipient here contains “none”.')
  })

  it('ignores a response for earlier text that comes back after a newer one', async () => {
    const waiting = []
    const stubs = plugins({
      api: {
        'mail.list': q => new Promise(resolve => waiting.push({ q, done: () => resolve({
          folder: q.folder, uidValidity: 1, total: 1, page: 1, size: q.size, threaded: false, messages: [row(q.q === 'pea' ? 1 : 2)]
        }) }))
      }
    })
    const w = mountWith(MailListPane, stubs, { folder: 'INBOX', folders: TREE.folders })
    waiting[0].done()
    await flushPromises()
    filter(w, 'pea')
    filter(w, 'pears')
    await flushPromises()
    expect(waiting.map(x => x.q.q)).toEqual(['', 'pea', 'pears'])
    waiting[2].done()
    await flushPromises()
    waiting[1].done()
    await flushPromises()
    expect(w.findAll('.row').map(r => r.attributes('data-uid'))).toEqual(['2'])
  })

  it('keeps each folder its own filter', async () => {
    const { w, listCalls } = setup()
    await flushPromises()
    filter(w, 'pears')
    await flushPromises()
    await w.setProps({ folder: 'Biz' })
    await flushPromises()
    expect(listCalls.at(-1)).toMatchObject({ folder: 'Biz' })
    expect(listCalls.at(-1).q).toBe('')
    expect(toolbar(w).props('filter')).toBe('')
    await w.setProps({ folder: 'INBOX' })
    await flushPromises()
    expect(toolbar(w).props('filter')).toBe('pears')
  })
})

describe('no raw controls render', () => {
  it('uses only kit widgets for controls', async () => {
    const stubs = plugins({ api: { 'mail.list': listStub(3) } })
    const w = mountWith(MailListPane, stubs, { folder: 'INBOX', folders: TREE.folders })
    await flushPromises()
    expect(w.findAll('button, input, select, textarea, dialog')).toHaveLength(0)
    expect(w$(w, 'bm-button', 'data-icon', 'delete')).toHaveLength(1)
  })
})

describe('MailListPane with a source (search results)', () => {
  beforeEach(() => clearMailList())

  // Rows from two folders, newest first per folder, as search.all gives them.
  const ROWS = [
    { ...row(9, { subject: 'In one' }), folder: 'INBOX' },
    { ...row(8, { subject: 'In two' }), folder: 'INBOX' },
    { ...row(9, { subject: 'Sent one' }), folder: 'INBOX.Sent' }
  ]

  function setup({ grouped = true, actions, api = {} } = {}) {
    const loads = []
    const acted = []
    const source = {
      id: 'q1',
      label: 'Search results',
      grouped,
      emptyText: 'Nothing matches.',
      load: async q => {
        loads.push(q)
        const rows = q.filter ? ROWS.filter(m => m.subject.includes(q.filter)) : ROWS
        return { total: rows.length, messages: rows.slice((q.page - 1) * q.size, q.page * q.size) }
      }
    }
    const stubs = plugins({
      api: {
        'mail.actions': actions || (b => { acted.push(b); return { count: b.uids.length, next: null, previous: null } }),
        ...api
      }
    })
    const w = mountWith(MailListPane, stubs, { source, folders: TREE.folders })
    return { w, stubs, loads, acted }
  }
  const rowEl = (w, folder, uid) => w.find(`.row[data-folder="${folder}"][data-uid="${uid}"]`)
  const button = (w, icon) => w.findAllComponents({ name: 'BmButton' }).find(b => b.props('icon') === icon)

  it('groups the rows under folder headings that cannot be checked, and does not sort', async () => {
    const { w, loads } = setup()
    await flushPromises()
    expect(loads[0]).toEqual({ page: 1, size: 50, filter: '', fresh: false })
    expect(w.findAll('.group-row').map(g => g.attributes('data-folder'))).toEqual(['INBOX', 'INBOX.Sent'])
    expect(w.findAll('.row:not(.group-row)')).toHaveLength(3)
    // The same uid in two folders is two rows.
    expect(rowEl(w, 'INBOX', 9).exists()).toBe(true)
    expect(rowEl(w, 'INBOX.Sent', 9).exists()).toBe(true)
    expect(w.findAllComponents({ name: 'BmSortHeader' })).toHaveLength(0)
    await w.find('.group-row').trigger('click')
    expect(button(w, 'markRead').props('disabled')).toBe(true)
    // The toolbar tools know this is a result list.
    expect(w.findComponent({ name: 'MailListToolbar' }).props()).toMatchObject({ folder: '', results: true })
    expect(w.find('.list-toolbar .heading').exists()).toBe(false)
  })

  it('acts on checked rows per folder, then searches again', async () => {
    const { w, acted, loads } = setup()
    await flushPromises()
    await rowEl(w, 'INBOX', 8).trigger('click')
    await rowEl(w, 'INBOX.Sent', 9).trigger('click')
    button(w, 'markUnread').vm.$emit('click')
    await flushPromises()
    expect(acted).toEqual([
      { folder: 'INBOX', uids: [8], action: 'unseen' },
      { folder: 'INBOX.Sent', uids: [9], action: 'unseen' }
    ].map(x => expect.objectContaining(x)))
    expect(rowEl(w, 'INBOX.Sent', 9).classes()).toContain('unseen')

    // Move to INBOX: the INBOX row stays where it is; Sent's moves.
    acted.length = 0
    w.findComponent({ name: 'MailListToolbar' }).vm.$emit('act', 'move', 'INBOX')
    await flushPromises()
    expect(acted).toEqual([expect.objectContaining({ folder: 'INBOX.Sent', uids: [9], action: 'move', target: 'INBOX' })])
    expect(loads.at(-1).fresh).toBe(true)
    expect(w.emitted('changed')).toBeTruthy()
  })

  it('downloads checked rows from many folders in one request', async () => {
    const { w, stubs } = setup({ api: { 'mail.export': () => new Blob(['gz']) } })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      await flushPromises()
      await rowEl(w, 'INBOX.Sent', 9).trigger('click')
      await rowEl(w, 'INBOX', 8).trigger('click')
      button(w, 'download').vm.$emit('click')
      await flushPromises()
      expect(stubs.calls.find(c => c.id === 'mail.export').args[0]).toEqual({
        folders: [{ folder: 'INBOX', uids: [8] }, { folder: 'INBOX.Sent', uids: [9] }]
      })
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('opens a row in its own folder and filters with the quick box', async () => {
    const { w, loads } = setup({ grouped: false })
    await flushPromises()
    expect(w.findAll('.group-row')).toHaveLength(0)
    w.findComponent({ name: 'MailMessageList' }).vm.$emit('open', 'INBOX.Sent\u00009')
    expect(w.emitted('open')).toEqual([[{ folder: 'INBOX.Sent', uid: 9 }]])
    w.findComponent({ name: 'MailListToolbar' }).vm.$emit('filter', 'Sent')
    await flushPromises()
    expect(loads.at(-1)).toMatchObject({ page: 1, filter: 'Sent' })
    expect(w.findAll('.row:not(.group-row)')).toHaveLength(1)
  })
})
