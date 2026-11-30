// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import SearchForm from '../components/SearchForm.vue'
import SearchResults from '../components/SearchResults.vue'
import SearchPage from '../pages/search.vue'
import SearchBox, { FILTER_DELAY } from '../components/SearchBox.global.vue'
import { searchStore, clearSearch } from '../stores/search.js'
import messages from '../messages.js'
import coreMessages from '#layers/core/messages/en.js'
import { kitStubs } from './kit-stubs.js'
import { resultPage, folderTree, row } from './fixtures.js'

const prefixed = (layer, m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [`${layer}.${k}`, v]))
const text = { ...prefixed('core', coreMessages), ...prefixed('search', messages) }

function plugins(api = {}, prefs) {
  return createPluginStubs({ reactive, messages: text, prefs, api: { 'folders.list': () => folderTree, ...api } })
}

// Follows the link through the mocked $router, as router-link would.
const RouterLink = {
  props: ['to'],
  emits: ['click'],
  template: '<a :href="to" @click.prevent="$emit(\'click\', $event); $router.push(to)"><slot /></a>'
}

function mountWith(component, stubs, { props, route = {} } = {}) {
  const $route = reactive({ query: route })
  const go = vi.fn(to => { $route.query = Object.fromEntries(new URL(to, 'http://x').searchParams) })
  const $router = { push: go, replace: vi.fn(to => go(to)) }
  const w = mount(component, {
    props,
    global: { mocks: { ...stubs.globals, $route, $router }, stubs: { ...kitStubs, RouterLink }, components: { SearchForm, SearchResults } }
  })
  return { w, $route, $router }
}

describe('SearchForm', () => {
  it('emits the query on submit', async () => {
    const { w } = mountWith(SearchForm, plugins(), { props: { query: { folder: 'INBOX', q: '', where: 'all' }, folders: folderTree.folders } })
    const submit = w.find('[data-widget="bm-button"]')
    expect(submit.attributes('disabled')).toBeDefined()
    await w.find('input[name="q"]').setValue('  apples ')
    await w.find('select[name="where"]').setValue('subject')
    await w.find('select[name="folder"]').setValue('INBOX.Lists.FSB')
    await w.find('form').trigger('submit')
    expect(w.emitted('submit')[0][0]).toEqual({ folder: 'INBOX.Lists.FSB', all: false, q: 'apples', where: 'subject' })
  })

  it('offers All folders first and submits it as all', async () => {
    const { w } = mountWith(SearchForm, plugins(), { props: { query: { folder: 'INBOX', q: 'figs', where: 'all' }, folders: folderTree.folders } })
    const opts = w.findAll('select[name="folder"] option')
    expect(opts[0].text()).toBe('All folders')
    await w.find('select[name="folder"]').setValue('0')
    await w.find('form').trigger('submit')
    expect(w.emitted('submit')[0][0]).toEqual({ folder: '', all: true, q: 'figs', where: 'all' })
    // An all-folders query from the URL selects it again.
    await w.setProps({ query: { folder: '', all: true, q: 'figs', where: 'all' } })
    expect(w.find('select[name="folder"]').element.selectedIndex).toBe(0)
  })

  it('submits on Enter and lists folders with group folders disabled', async () => {
    const { w } = mountWith(SearchForm, plugins(), { props: { query: { q: 'pears' }, folders: folderTree.folders } })
    await w.find('input[name="q"]').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('submit')[0][0]).toEqual({ folder: 'INBOX', all: false, q: 'pears', where: 'all' })
    const opts = w.findAll('select[name="folder"] option')
    expect(opts.map(o => o.element.textContent)).toEqual(['All folders', 'INBOX', '  Lists', '    FSB'])
    expect(opts[2].attributes('disabled')).toBeDefined()
    expect(w.findAll('select[name="where"] option').map(o => o.text())).toEqual(['From', 'To', 'Cc', 'Subject', 'Body', 'All fields'])
  })
})

describe('SearchResults', () => {
  it('shows rows in the list columns and pages', async () => {
    const result = resultPage({ page: 2, size: 10, total: 25 })
    const read = { seen: true, answered: true, flagged: false, draft: false, forwarded: false, mdnSent: false }
    result.messages[0] = row(990, { subject: '', flags: read, attachment: true, date: '2026-11-16T03:05:00.000Z' })
    const { w } = mountWith(SearchResults, plugins(), { props: { result } })
    expect(w.text()).toContain('11–20 of 25')
    const rows = w.findAll('.search-row')
    expect(rows).toHaveLength(10)
    expect(rows[0].find('.search-row__subject').text()).toBe('(no subject)')
    expect(rows[0].classes()).not.toContain('search-row--unseen')
    expect(rows[1].classes()).toContain('search-row--unseen')
    expect(rows[1].find('.search-row__from').text()).toBe('Sender 989')
    expect(rows[1].find('.search-row__size').text()).toBe('2.0 KB')
    // Default time zone America/Los_Angeles: 03:05 UTC is still Nov 15.
    expect(rows[0].find('.search-row__date').text()).toBe('Nov 15, 2026')
    expect(rows[0].find('.search-row__date').attributes('title')).toBe('Sun, Nov 15, 2026, 07:05 PM PST')
    const [prev, next] = w.findAll('[data-widget="bm-button"]')
    await prev.trigger('click')
    await next.trigger('click')
    expect(w.emitted('page')).toEqual([[1], [3]])
  })

  it('shows the plain A and + markers, and no flag icons', () => {
    const result = resultPage({ total: 3 })
    const f = { seen: true, answered: false, flagged: true, draft: false, forwarded: false, mdnSent: false }
    result.messages[0] = row(1, { flags: { ...f, answered: true }, attachment: true })
    result.messages[1] = row(2, { flags: f })
    result.messages[2] = row(3, { flags: f, attachment: true })
    const { w } = mountWith(SearchResults, plugins(), { props: { result } })
    const markers = w.findAll('.search-row__flags').map(c => c.findAll('.marker').map(m => [m.text(), m.attributes('title')]))
    expect(markers).toEqual([
      [['A', 'Answered'], ['+', 'Has an attachment']],
      [],
      [['+', 'Has an attachment']]
    ])
    expect(w.find('[data-widget="bm-icon"]').exists()).toBe(false)
  })

  it('the subject links to the message view', async () => {
    const { w, $router } = mountWith(SearchResults, plugins(), { props: { result: resultPage({ folder: 'INBOX.Lists.FSB', total: 2 }) } })
    const link = w.findAll('.search-row__link')[1]
    expect(link.attributes('href')).toBe('/message?folder=INBOX.Lists.FSB&uid=999')
    await link.trigger('click')
    expect($router.push).toHaveBeenCalledWith('/message?folder=INBOX.Lists.FSB&uid=999')
    expect(w.emitted('open')).toBeUndefined()
  })

  it('all folders: a Folder column, and each row opens in its own folder', async () => {
    const page = resultPage({ total: 2 })
    const result = {
      total: 2, page: 1, size: 50, folders: 3, failed: [],
      messages: [{ ...page.messages[0], uid: 7, folder: 'INBOX' }, { ...page.messages[1], uid: 7, folder: 'INBOX.Lists.FSB' }]
    }
    const { w } = mountWith(SearchResults, plugins(), { props: { result, folders: folderTree.folders } })
    const rows = w.findAll('.search-row')
    expect(rows).toHaveLength(2)
    expect(rows.map(r => r.find('.search-row__folder').text())).toEqual(['INBOX', 'FSB'])
    expect(rows[1].find('.search-row__folder').attributes('title')).toBe('INBOX.Lists.FSB')
    expect(w.findAll('.search-row__link').map(l => l.attributes('href'))).toEqual(['/message?folder=INBOX&uid=7', '/message?folder=INBOX.Lists.FSB&uid=7'])
    w.findComponent({ name: 'BmVirtualList' }).vm.$emit('open', 'INBOX.Lists.FSB\u00007')
    expect(w.emitted('open')).toEqual([[{ folder: 'INBOX.Lists.FSB', uid: 7 }]])
  })

  it('the correspondence view: a received or sent mark first, then the folder', () => {
    const page = resultPage({ total: 2 })
    const result = {
      who: 'ann@example.com', total: 2, page: 1, size: 50, folders: 2, failed: [], limited: false,
      messages: [{ ...page.messages[0], uid: 4, folder: 'INBOX.Sent', incoming: false }, { ...page.messages[1], uid: 3, folder: 'INBOX', incoming: true }]
    }
    const { w } = mountWith(SearchResults, plugins(), { props: { result, folders: folderTree.folders } })
    const rows = w.findAll('.search-row')
    expect(rows.map(r => [r.find('.search-row__dir').text(), r.find('.search-row__dir').attributes('title')])).toEqual([['→', 'Sent'], ['←', 'Received']])
    const first = rows[0].findAll('span').filter(x => x.element.parentElement === rows[0].element).map(x => x.classes()[0])
    expect(first.slice(0, 2)).toEqual(['search-row__dir', 'search-row__folder'])
  })

  it('has no Folder column for a one-folder search', () => {
    const { w } = mountWith(SearchResults, plugins(), { props: { result: resultPage({ total: 2 }) } })
    expect(w.find('.search-row__folder').exists()).toBe(false)
  })

  it('disables Next on the last page', () => {
    const { w } = mountWith(SearchResults, plugins(), { props: { result: resultPage({ page: 3, size: 10, total: 25 }) } })
    expect(w.text()).toContain('21–25 of 25')
    const [prev, next] = w.findAll('[data-widget="bm-button"]')
    expect(prev.attributes('disabled')).toBeUndefined()
    expect(next.attributes('disabled')).toBeDefined()
  })

  it('uses the columns from the list prefs', () => {
    const stubs = plugins({}, { list: { columns: ['subject', 'to', 'priority'] } })
    const { w } = mountWith(SearchResults, stubs, { props: { result: resultPage({ total: 1 }) } })
    const cells = w.find('.search-row').findAll(':scope > span').map(s => s.classes()[0])
    expect(cells).toEqual(['search-row__subject', 'search-row__to'])
  })
})

describe('search page', () => {
  beforeEach(() => clearSearch())

  it('starts empty and searches on submit', async () => {
    const search = vi.fn(q => resultPage({ page: q.page, size: q.size, total: 25 }))
    const stubs = plugins({ 'search.search': search }, { display: { pageSize: 10 } })
    const { w, $router } = mountWith(SearchPage, stubs)
    await flushPromises()
    expect(w.find('[data-widget="bm-empty-state"]').attributes('data-title')).toBe('Search your mail')
    await w.find('input[name="q"]').setValue('apples')
    await w.find('form').trigger('submit')
    expect($router.push).toHaveBeenCalledWith('/search?folder=INBOX&q=apples&where=all')
    await flushPromises()
    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0][0]).toMatchObject({ folder: 'INBOX', q: 'apples', where: 'all', page: 1, size: 10 })
    expect(w.findAll('.search-row')).toHaveLength(10)

    await w.findAll('[data-widget="bm-button"]').at(-1).trigger('click') // Next
    expect($router.push).toHaveBeenLastCalledWith('/search?folder=INBOX&q=apples&where=all&page=2')
    await flushPromises()
    expect(search.mock.calls[1][0].page).toBe(2)
    expect(searchStore.result.page).toBe(2)
    expect(w.text()).toContain('11–20 of 25')

    await w.findAll('[data-widget="bm-button"]').at(-2).trigger('click') // Previous
    expect($router.push).toHaveBeenLastCalledWith('/search?folder=INBOX&q=apples&where=all')
    await flushPromises()
    expect(search.mock.calls[2][0].page).toBe(1)

    // The list's open event (Enter on a row) opens the message view. The
    // subject link is tested with SearchResults.
    await w.findAll('.vl-row')[1].trigger('click')
    expect($router.push).toHaveBeenLastCalledWith('/message?folder=INBOX&uid=999')
  })

  it('runs the search in the URL and shows no matches', async () => {
    const stubs = plugins({ 'search.search': q => resultPage({ folder: q.folder, total: 0 }) })
    const { w } = mountWith(SearchPage, stubs, { route: { folder: 'INBOX.Lists.FSB', q: 'zzz', where: 'body' } })
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'search.search').args[0]).toMatchObject({ folder: 'INBOX.Lists.FSB', q: 'zzz', where: 'body' })
    expect(w.find('[data-widget="bm-empty-state"]').attributes('data-title')).toBe('No messages found')
  })

  it('keeps the results when coming back', async () => {
    const search = vi.fn(q => resultPage({ page: q.page, size: q.size }))
    const stubs = plugins({ 'search.search': search })
    const route = { folder: 'INBOX', q: 'a', where: 'all' }
    const first = mountWith(SearchPage, stubs, { route })
    await flushPromises()
    first.w.unmount()
    const again = mountWith(SearchPage, stubs, { route })
    await flushPromises()
    expect(search).toHaveBeenCalledTimes(1)
    expect(again.w.findAll('.search-row').length).toBeGreaterThan(0)
  })

  it('reads the page from the URL', async () => {
    const search = vi.fn(q => resultPage({ page: q.page, size: q.size, total: 25 }))
    const stubs = plugins({ 'search.search': search }, { display: { pageSize: 10 } })
    const { w } = mountWith(SearchPage, stubs, { route: { folder: 'INBOX', q: 'a', where: 'from', page: '3' } })
    await flushPromises()
    expect(search.mock.calls[0][0]).toMatchObject({ folder: 'INBOX', q: 'a', where: 'from', page: 3, size: 10 })
    expect(w.text()).toContain('21–25 of 25')
  })

  it('searches again when the page in the URL differs from the kept one', async () => {
    const search = vi.fn(q => resultPage({ page: q.page, size: q.size, total: 25 }))
    const stubs = plugins({ 'search.search': search }, { display: { pageSize: 10 } })
    mountWith(SearchPage, stubs, { route: { q: 'a' } }).w.unmount()
    await flushPromises()
    mountWith(SearchPage, stubs, { route: { q: 'a', page: '2' } })
    await flushPromises()
    expect(search.mock.calls.map(c => c[0].page)).toEqual([1, 2])
  })

  it('goes to the last page when the URL page is past the end', async () => {
    const search = vi.fn(q => resultPage({ page: q.page, size: q.size, total: 25 }))
    const stubs = plugins({ 'search.search': search }, { display: { pageSize: 10 } })
    const { w, $router } = mountWith(SearchPage, stubs, { route: { q: 'a', page: '9' } })
    await flushPromises()
    expect($router.replace).toHaveBeenCalledWith('/search?folder=INBOX&q=a&where=all&page=3')
    await flushPromises()
    expect(search.mock.calls.map(c => c[0].page)).toEqual([9, 3])
    expect(w.text()).toContain('21–25 of 25')
  })

  it('shows an error in the UI language', async () => {
    const stubs = plugins({ 'search.search': () => { throw apiError('MAIL_SERVER', 'IMAP is down.') } })
    const { w } = mountWith(SearchPage, stubs, { route: { q: 'a' } })
    await flushPromises()
    const empty = w.find('[data-widget="bm-empty-state"]')
    expect(empty.attributes('data-title')).toBe('Search failed')
    expect(empty.attributes('data-text')).toBe(coreMessages['error.MAIL_SERVER'])
  })
})

describe('SearchBox', () => {
  afterEach(() => vi.useRealTimers())

  // Mounts the box the way the list toolbar does: filter in, filter events out.
  function box(props = {}, route) {
    vi.useFakeTimers()
    const r = mountWith(SearchBox, plugins(), { props: { folder: 'INBOX', ...props }, route })
    r.w.setProps({ 'onFilter': v => r.w.setProps({ filter: v }) })
    return r
  }
  const typed = async (w, v) => { await w.find('input').setValue(v) }
  const sent = w => (w.emitted('filter') || []).map(e => e[0])

  it('filters the open folder after a pause in typing, once per pause', async () => {
    const { w, $router } = box({ folder: 'INBOX.Lists.FSB' }, { folder: 'Other' })
    expect(w.find('[data-widget="bm-input"]').text()).toBe('Search FSB')
    await typed(w, 'p')
    await typed(w, 'pe')
    await typed(w, '  pears ')
    vi.advanceTimersByTime(FILTER_DELAY - 1)
    expect(sent(w)).toEqual([])
    vi.advanceTimersByTime(1)
    expect(sent(w)).toEqual(['pears'])
    // No page change: the list filters in place.
    expect($router.push).not.toHaveBeenCalled()
    // The same text again sends nothing.
    await typed(w, 'pears  ')
    vi.advanceTimersByTime(FILTER_DELAY)
    expect(sent(w)).toEqual(['pears'])
  })

  it('filters at once on Enter, and an empty box shows the whole list at once', async () => {
    const { w, $router } = box()
    await typed(w, 'plums')
    await w.find('input').trigger('keydown', { key: 'Enter' })
    expect(sent(w)).toEqual(['plums'])
    vi.advanceTimersByTime(FILTER_DELAY)
    expect(sent(w)).toEqual(['plums'])
    await typed(w, '')
    expect(sent(w)).toEqual(['plums', ''])
    await w.find('input').trigger('keydown', { key: 'Enter' })
    expect(sent(w)).toEqual(['plums', ''])
    expect($router.push).not.toHaveBeenCalled()
  })

  it('drops pending text when the folder changes and shows that folder\'s filter', async () => {
    const { w } = box()
    await typed(w, 'figs')
    await w.setProps({ folder: 'INBOX.Sent', filter: 'dates' })
    vi.advanceTimersByTime(FILTER_DELAY * 2)
    expect(sent(w)).toEqual([])
    expect(w.find('input').element.value).toBe('dates')
  })

  it('shows the list\'s filter when the list clears it in the same folder', async () => {
    const { w } = box()
    await typed(w, 'figs')
    vi.advanceTimersByTime(FILTER_DELAY)
    expect(sent(w)).toEqual(['figs'])
    await w.setProps({ filter: 'figs' })
    expect(w.find('input').element.value).toBe('figs')
    await w.setProps({ filter: '' })
    expect(w.find('input').element.value).toBe('')
    vi.advanceTimersByTime(FILTER_DELAY * 2)
    expect(sent(w)).toEqual(['figs'])
  })

  it('falls back to the URL folder, then INBOX', () => {
    expect(mountWith(SearchBox, plugins(), { route: { folder: 'INBOX.Lists' } }).w.find('[data-widget="bm-input"]').text()).toBe('Search Lists')
    expect(mountWith(SearchBox, plugins()).w.find('[data-widget="bm-input"]').text()).toBe('Search INBOX')
  })

  it('opens the advanced search with a magnifying glass button, keeping typed words', async () => {
    const { w, $router } = mountWith(SearchBox, plugins(), { props: { folder: 'INBOX' } })
    const button = w.find('[data-widget="bm-button"]')
    expect(button.attributes('title')).toBe('Advanced search')
    expect(button.attributes('data-icon')).toBe('search')
    await button.trigger('click')
    expect($router.push).toHaveBeenLastCalledWith('/search?folder=INBOX')
    await w.find('input').setValue('plums')
    await button.trigger('click')
    expect($router.push).toHaveBeenLastCalledWith('/search?folder=INBOX&q=plums')
  })
})
