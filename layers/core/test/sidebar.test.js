// @vitest-environment happy-dom
// The collapsible sidebar: the toggle, session memory, the narrow-window
// drawer, and the layout modes.
import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, markRaw, h, defineComponent } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { kitStubs } from './kit-stubs.js'
import messages from '../messages/en.js'
import { sidebar, initSidebar, STORAGE_KEY, NARROW_QUERY } from '../stores/sidebar.js'
import CoreTopBar from '../components/CoreTopBar.vue'
import CoreTwoPane, { SIDEBAR_ID } from '../components/CoreTwoPane.vue'
import DefaultLayout from '../layouts/default.vue'
import { createRegistry } from '../lib/registry.js'

const coreMessages = Object.fromEntries(Object.entries(messages).map(([k, v]) => [`core.${k}`, v]))

// A window with its own sessionStorage and a width that can change.
function fakeWindow({ narrow = false, stored = null } = {}) {
  const data = new Map(stored ? [[STORAGE_KEY, stored]] : [])
  const listeners = new Set()
  const media = {
    matches: narrow,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn)
  }
  return {
    data,
    sessionStorage: {
      getItem: k => (data.has(k) ? data.get(k) : null),
      setItem: (k, v) => data.set(k, String(v)),
      removeItem: k => data.delete(k)
    },
    matchMedia: q => { media.query = q; return media },
    media,
    resize(isNarrow) { media.matches = isNarrow; for (const fn of listeners) fn({ matches: isNarrow }) }
  }
}

describe('sidebar store', () => {
  it('a wide window starts with the sidebar shown; the toggle hides it for the session', () => {
    const win = fakeWindow()
    initSidebar(win)
    expect(win.media.query).toBe(NARROW_QUERY)
    expect(sidebar.visible).toBe(true)
    sidebar.toggle()
    expect(sidebar.visible).toBe(false)
    expect(win.data.get(STORAGE_KEY)).toBe('collapsed')
    // A reload in the same tab.
    initSidebar(win)
    expect(sidebar.collapsed).toBe(true)
    sidebar.toggle()
    expect(win.data.has(STORAGE_KEY)).toBe(false)
    // A new session (new storage) starts shown.
    initSidebar(fakeWindow())
    expect(sidebar.visible).toBe(true)
  })

  it('a narrow window starts closed and opens a drawer, without touching the session memory', () => {
    const win = fakeWindow({ narrow: true })
    initSidebar(win)
    expect(sidebar.visible).toBe(false)
    sidebar.toggle()
    expect(sidebar.drawerOpen).toBe(true)
    expect(sidebar.visible).toBe(true)
    expect(win.data.has(STORAGE_KEY)).toBe(false)
    sidebar.close()
    expect(sidebar.visible).toBe(false)
  })

  it('follows the window width; the drawer shuts when it changes', () => {
    const win = fakeWindow()
    initSidebar(win)
    win.resize(true)
    expect(sidebar.narrow).toBe(true)
    sidebar.toggle()
    win.resize(false)
    expect(sidebar.narrow).toBe(false)
    expect(sidebar.drawerOpen).toBe(false)
    expect(sidebar.visible).toBe(true)
  })

  it('works without storage or matchMedia', () => {
    const win = { get sessionStorage() { throw new Error('denied') } }
    initSidebar(win)
    sidebar.toggle()
    expect(sidebar.collapsed).toBe(true)
    initSidebar(null)
    expect(sidebar.collapsed).toBe(false)
  })
})

function mountWith(component, { path = '/options/display', withSidebar = true, tools, slots } = {}) {
  const stubs = createPluginStubs({ reactive, messages: coreMessages })
  const registry = createRegistry({ reactive, markRaw })
  if (withSidebar) registry.registerSidebar({ id: 'folders', layer: 'mail', component: { render: () => h('nav', { class: 'folder-side' }) }, ...(tools ? { tools } : {}) })
  const route = reactive({ path, fullPath: path, params: {}, meta: {} })
  const NuxtLink = defineComponent({ props: ['to'], setup: (p, { slots: s }) => () => h('a', { href: p.to }, s.default?.()) })
  const w = mount(component, {
    slots,
    global: {
      mocks: { ...stubs.globals, $registry: registry, $route: route, $router: { replace() {}, push() {} }, $config: { public: {} } },
      stubs: { ...kitStubs(), NuxtLink, CoreTopBar: true },
      components: { CoreTwoPane }
    }
  })
  return { w, route, stubs }
}

describe('top bar toggle', () => {
  beforeEach(() => initSidebar(fakeWindow()))

  const button = w => w.findAllComponents({ name: 'BmButton' }).find(b => b.classes('sidebar-toggle'))

  it('is a Show folders toggle right after the brand, pressed while the folders show', async () => {
    const { w } = mountWith(CoreTopBar)
    const b = button(w)
    expect(w.find('.top-bar > a.brand + .sidebar-tools').exists()).toBe(true)
    expect(w.find('.sidebar-tools').element.firstElementChild).toBe(b.element)
    expect(b.props()).toMatchObject({ icon: 'folders', title: 'Hide folders', pressed: true })
    expect(b.attributes('aria-controls')).toBe(SIDEBAR_ID)
    await b.vm.$emit('click')
    expect(sidebar.collapsed).toBe(true)
    expect(button(w).props()).toMatchObject({ title: 'Show folders', pressed: false })
  })

  it('is pressed on a phone only while the drawer is open', async () => {
    initSidebar(fakeWindow({ narrow: true }))
    const { w } = mountWith(CoreTopBar)
    expect(button(w).props()).toMatchObject({ title: 'Show folders', pressed: false })
    await button(w).vm.$emit('click')
    expect(button(w).props()).toMatchObject({ title: 'Hide folders', pressed: true })
  })

  it('shows the sidebar tools just right of the toggle', () => {
    const tools = { render: () => h('button', { class: 'tool', title: 'Tool' }) }
    const { w } = mountWith(CoreTopBar, { tools })
    expect(w.find('.sidebar-tools .sidebar-toggle + .tool').exists()).toBe(true)
  })

  it('is not there without a registered sidebar', () => {
    const { w } = mountWith(CoreTopBar, { withSidebar: false })
    expect(button(w)).toBeUndefined()
  })
})

describe('layout modes', () => {
  const mode = w => w.find('.two-pane').classes().find(c => c.startsWith('two-pane--'))
  const page = { default: () => h('div', { class: 'page' }) }

  it('side, hidden, and back, with the page mounted throughout', async () => {
    initSidebar(fakeWindow())
    const { w } = mountWith(DefaultLayout, { slots: page })
    expect(mode(w)).toBe('two-pane--side')
    const pageEl = w.find('.page').element
    sidebar.toggle()
    await flushPromises()
    expect(mode(w)).toBe('two-pane--hidden')
    expect(w.find('.page').element).toBe(pageEl)
    expect(w.find('.backdrop').exists()).toBe(false)
    sidebar.toggle()
    await flushPromises()
    expect(mode(w)).toBe('two-pane--side')
    expect(w.find('.page').element).toBe(pageEl)
  })

  it('narrow: closed, then a drawer with a backdrop that closes it; navigation closes it too', async () => {
    initSidebar(fakeWindow({ narrow: true }))
    const { w, route } = mountWith(DefaultLayout, { slots: page })
    expect(mode(w)).toBe('two-pane--closed')
    sidebar.toggle()
    await flushPromises()
    expect(mode(w)).toBe('two-pane--drawer')
    expect(w.find(`#${SIDEBAR_ID}`).attributes('role')).toBe('dialog')
    await w.find('.backdrop').trigger('click')
    expect(mode(w)).toBe('two-pane--closed')

    sidebar.toggle()
    await flushPromises()
    await w.find('.two-pane').trigger('keydown', { key: 'Escape' })
    expect(mode(w)).toBe('two-pane--closed')

    sidebar.toggle()
    await flushPromises()
    route.fullPath = '/?folder=INBOX' // tapping a folder navigates
    await flushPromises()
    expect(mode(w)).toBe('two-pane--closed')
  })

  it('collapsing leaves the saved width alone', async () => {
    initSidebar(fakeWindow())
    const { w, stubs } = mountWith(DefaultLayout, { slots: page })
    sidebar.toggle()
    await flushPromises()
    expect(stubs.$prefs.get('layout').foldersWidth).toBe(190)
    expect(w.findComponent({ name: 'BmSplitPane' }).props('sizes')).toEqual([190])
  })
})
