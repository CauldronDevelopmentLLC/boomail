// @vitest-environment happy-dom
// The right-hand aside (phase 4): registry, session memory, the top bar
// toggle, the layout modes and the resizable pane; and with AI off or no
// aside, the shell exactly as before.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, markRaw, h, defineComponent, nextTick } from 'vue'
import { createPluginStubs, createApiStub } from '#shared/plugins.js'
import { ASSISTANT_WIDTH } from '#shared/prefs/layout.js'
import { kitStubs } from './kit-stubs.js'
import messages from '../messages/en.js'
import { aside, initAside, asideEntry, STORAGE_KEY, PORTRAIT_QUERY } from '../stores/aside.js'
import { sidebar, initSidebar, NARROW_QUERY } from '../stores/sidebar.js'
import { createRegistry } from '../lib/registry.js'
import CoreTopBar from '../components/CoreTopBar.vue'
import CoreTwoPane from '../components/CoreTwoPane.vue'
import CoreAside, { ASIDE_ID, SAVE_DELAY, MIN_WIDTH, MAX_WIDTH } from '../components/CoreAside.vue'
import DefaultLayout from '../layouts/default.vue'

const coreMessages = Object.fromEntries(Object.entries(messages).map(([k, v]) => [`core.${k}`, v]))

// A window with its own sessionStorage, width and orientation.
function fakeWindow({ narrow = false, portrait = false, stored = null } = {}) {
  const data = new Map(stored ? [[STORAGE_KEY, stored]] : [])
  const mk = matches => {
    const listeners = new Set()
    return { matches, listeners, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) }
  }
  const queries = { [NARROW_QUERY]: mk(narrow), [PORTRAIT_QUERY]: mk(portrait) }
  const set = (q, v) => { queries[q].matches = v; for (const fn of queries[q].listeners) fn({ matches: v }) }
  return {
    data,
    sessionStorage: {
      getItem: k => (data.has(k) ? data.get(k) : null),
      setItem: (k, v) => data.set(k, String(v)),
      removeItem: k => data.delete(k)
    },
    matchMedia: q => queries[q],
    resize: v => set(NARROW_QUERY, v),
    turn: v => set(PORTRAIT_QUERY, v)
  }
}

const Pane = defineComponent({ name: 'AiPaneStub', render: () => h('div', { class: 'ai-pane' }, 'chat') })
const entry = (extra = {}) => ({ id: 'assistant', layer: 'ai', component: Pane, label: 'ai.pane.title', icon: 'assistant', iconOff: 'assistantOff', order: 10, ...extra })

function mountWith(component, { ai = { site: true, enabled: true }, asides = [entry()], withSidebar = true, slots, props, prefs } = {}) {
  const stubs = createPluginStubs({ reactive, messages: { ...coreMessages, 'ai.pane.title': 'Assistant' }, ai, prefs })
  const registry = createRegistry({ reactive, markRaw })
  if (withSidebar) registry.registerSidebar({ id: 'folders', layer: 'mail', component: { render: () => h('nav', { class: 'folder-side' }) } })
  for (const a of asides) registry.registerAside(a)
  const route = reactive({ path: '/', fullPath: '/', params: {}, meta: {} })
  const NuxtLink = defineComponent({ props: ['to'], setup: (p, { slots: s }) => () => h('a', { href: p.to }, s.default?.()) })
  const w = mount(component, {
    slots,
    props,
    attachTo: document.body,
    global: {
      mocks: { ...stubs.globals, $registry: registry, $route: route, $router: { replace() {}, push() {} }, $config: { public: {} } },
      stubs: { ...kitStubs(), NuxtLink, CoreTopBar: true },
      components: { CoreTwoPane, CoreAside }
    }
  })
  return { w, route, stubs, registry }
}

let wrappers = []
const track = r => { wrappers.push(r.w); return r }
beforeEach(() => {
  initSidebar(fakeWindow())
  initAside(fakeWindow())
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  vi.useRealTimers()
})

describe('aside store', () => {
  it('wide: shown at first; the toggle hides it for the session', () => {
    const win = fakeWindow()
    initAside(win)
    expect(aside.mode).toBe('side')
    aside.toggle()
    expect(aside.mode).toBe('hidden')
    expect(aside.visible).toBe(false)
    expect(win.data.get(STORAGE_KEY)).toBe('collapsed')
    initAside(win) // a reload in the same tab
    expect(aside.collapsed).toBe(true)
    aside.toggle()
    expect(win.data.has(STORAGE_KEY)).toBe(false)
    initAside(fakeWindow()) // a new browser session
    expect(aside.visible).toBe(true)
  })

  it('narrow portrait: closed, then a bottom sheet; landscape: a right drawer', () => {
    const win = fakeWindow({ narrow: true, portrait: true })
    initAside(win)
    expect(aside.mode).toBe('closed')
    aside.toggle()
    expect(aside.mode).toBe('sheet')
    expect(win.data.has(STORAGE_KEY)).toBe(false)
    win.turn(false) // turning the phone keeps it open
    expect(aside.mode).toBe('drawer')
    aside.close()
    expect(aside.mode).toBe('closed')
  })

  it('a width change shuts the sheet; back to wide it shows as before', () => {
    const win = fakeWindow()
    initAside(win)
    win.resize(true)
    aside.toggle()
    expect(aside.visible).toBe(true)
    win.resize(false)
    expect(aside.mode).toBe('side')
    win.resize(true)
    expect(aside.mode).toBe('closed')
  })

  it('opening it on a phone closes the folder drawer', () => {
    initSidebar(fakeWindow({ narrow: true }))
    initAside(fakeWindow({ narrow: true }))
    sidebar.toggle()
    expect(sidebar.drawerOpen).toBe(true)
    aside.toggle()
    expect(sidebar.drawerOpen).toBe(false)
  })

  it('works without storage or matchMedia', () => {
    initAside({ get sessionStorage() { throw new Error('denied') } })
    aside.toggle()
    expect(aside.collapsed).toBe(true)
    initAside(null)
    expect(aside.mode).toBe('side')
  })

  it('asideEntry needs a session, AI on and an enabled entry', () => {
    const registry = createRegistry({ reactive, markRaw })
    const $session = reactive({ loggedIn: true, ai: { site: true, enabled: true } })
    expect(asideEntry({ $session, $registry: registry })).toBe(null)
    registry.registerAside(entry())
    expect(asideEntry({ $session, $registry: registry })?.id).toBe('assistant')
    $session.ai.enabled = false
    expect(asideEntry({ $session, $registry: registry })).toBe(null)
    $session.ai.enabled = true
    $session.loggedIn = false
    expect(asideEntry({ $session, $registry: registry })).toBe(null)
  })
})

describe('registry asides', () => {
  it('checks entries and keeps them by order; aside is the first enabled', async () => {
    const r = createRegistry({ reactive, markRaw })
    expect(() => r.registerAside({ id: 'x', layer: 'ai' })).toThrow(/Bad aside entry/)
    expect(r.aside).toBe(null)
    const state = reactive({ on: false })
    r.registerAside(entry({ id: 'b', order: 20 }))
    r.registerAside(entry({ id: 'a', order: 10, enabled: () => state.on }))
    expect(r.asides.map(a => a.id)).toEqual(['a', 'b'])
    expect(r.aside.id).toBe('b')
    state.on = true
    expect(r.aside.id).toBe('a')
    r.registerAside(entry({ id: 'a', order: 30 }))
    expect(r.asides.map(a => a.id)).toEqual(['b', 'a'])
  })
})

describe('top bar toggle', () => {
  const toggle = w => w.findAllComponents({ name: 'BmButton' }).find(b => b.classes('aside-toggle'))

  it('ends the nav, labelled Agent: bot while shown, bot-off while hidden', async () => {
    const { w } = track(mountWith(CoreTopBar))
    const b = toggle(w)
    expect(w.find('.nav').element.lastElementChild).toBe(b.element)
    expect(b.props()).toMatchObject({ icon: 'assistant', label: 'Agent', title: 'Hide assistant', pressed: true })
    expect(b.attributes('aria-controls')).toBe(ASIDE_ID)
    await b.vm.$emit('click')
    expect(aside.collapsed).toBe(true)
    expect(toggle(w).props()).toMatchObject({ icon: 'assistantOff', title: 'Show assistant', pressed: false })
  })

  it('sits just before Options', async () => {
    const { w, registry } = track(mountWith(CoreTopBar))
    registry.registerNav({ id: 'mail', layer: 'mail', label: 'mail.nav', icon: 'markUnread', to: '/', order: 10 })
    registry.registerNav({ id: 'options', layer: 'options', label: 'options.nav', icon: 'options', to: '/options', order: 900 })
    await w.vm.$nextTick()
    const kids = [...w.find('.nav').element.children]
    const at = kids.indexOf(toggle(w).element)
    expect(kids[at + 1].getAttribute('data-nav')).toBe('options')
    expect(kids[at - 1].getAttribute('data-nav')).toBe('mail')
    expect(w.findAll('.aside-toggle')).toHaveLength(1)
  })

  it('on a phone it opens and shuts the sheet', async () => {
    initAside(fakeWindow({ narrow: true, portrait: true }))
    const { w } = track(mountWith(CoreTopBar))
    expect(toggle(w).props()).toMatchObject({ icon: 'assistantOff', title: 'Show assistant', pressed: false })
    await toggle(w).vm.$emit('click')
    expect(aside.mode).toBe('sheet')
    expect(toggle(w).props()).toMatchObject({ icon: 'assistant', title: 'Hide assistant', pressed: true })
  })

  it('without iconOff the entry icon shows both ways', async () => {
    const { w } = track(mountWith(CoreTopBar, { asides: [entry({ iconOff: undefined })] }))
    await toggle(w).vm.$emit('click')
    expect(toggle(w).props('icon')).toBe('assistant')
  })

  it.each([
    ['AI off for the user', { ai: { site: true, enabled: false } }],
    ['AI off for the site', { ai: { site: false, enabled: false } }],
    ['no aside registered', { asides: [] }],
    ['the aside not enabled', { asides: [entry({ enabled: () => false })] }]
  ])('is not there with %s', (_, opts) => {
    const { w } = track(mountWith(CoreTopBar, opts))
    expect(toggle(w)).toBeUndefined()
    expect(w.find('.aside-toggle').exists()).toBe(false)
  })

  it('appears when AI turns on (after $session.refresh)', async () => {
    const { w, stubs } = track(mountWith(CoreTopBar, { ai: { site: true, enabled: false } }))
    expect(toggle(w)).toBeUndefined()
    stubs.$session.ai.enabled = true
    await nextTick()
    expect(toggle(w)).toBeDefined()
  })
})

describe('layout with the aside', () => {
  const page = { default: () => h('div', { class: 'page' }, 'page') }

  it('without AI the shell is as before: no aside, no class', () => {
    for (const opts of [{ ai: { site: false, enabled: false } }, { asides: [] }, { ai: { site: true, enabled: false } }]) {
      const { w } = track(mountWith(DefaultLayout, { slots: page, ...opts }))
      expect(w.find('main.bm-main').classes()).toEqual(['bm-main'])
      expect(w.find('aside').exists()).toBe(false)
      expect(w.find('.ai-pane').exists()).toBe(false)
      expect(w.find('main.bm-main').element.children).toHaveLength(1)
      expect(w.find('main.bm-main > .two-pane .page').exists()).toBe(true)
    }
    const { w } = track(mountWith(DefaultLayout, { slots: page, asides: [], withSidebar: false }))
    // Only Vue's v-if placeholder comment is new.
    expect(w.find('main.bm-main').element.innerHTML.replace(/<!--v-if-->/g, '')).toBe('<div class="page">page</div>')
  })

  it('with AI on: the pane right of the page, named by its label', () => {
    const { w } = track(mountWith(DefaultLayout, { slots: page }))
    const main = w.find('main.bm-main')
    expect(main.classes()).toContain('bm-main--aside')
    const el = w.find(`aside#${ASIDE_ID}`)
    expect(el.exists()).toBe(true)
    expect(el.classes()).toContain('core-aside--side')
    expect(el.attributes('aria-label')).toBe('Assistant')
    expect(el.attributes('style')).toContain(`--bm-aside-width: ${ASSISTANT_WIDTH}px`)
    expect(main.element.lastElementChild).toBe(el.element)
    expect(main.element.firstElementChild.classList.contains('two-pane')).toBe(true)
    expect(el.find('.ai-pane').exists()).toBe(true)
  })

  it('works without a sidebar too', () => {
    const { w } = track(mountWith(DefaultLayout, { slots: page, withSidebar: false }))
    const kids = [...w.find('main.bm-main').element.children].map(e => e.className)
    expect(kids).toEqual(['page', 'core-aside core-aside--side'])
  })

  it('hiding and showing keeps the page and the chat mounted', async () => {
    const { w } = track(mountWith(DefaultLayout, { slots: page }))
    const pageEl = w.find('.page').element
    const chatEl = w.find('.ai-pane').element
    aside.toggle()
    await flushPromises()
    expect(w.find('aside').classes()).toContain('core-aside--hidden')
    expect(w.find('.ai-pane').element).toBe(chatEl)
    aside.toggle()
    await flushPromises()
    expect(w.find('aside').classes()).toContain('core-aside--side')
    expect(w.find('.page').element).toBe(pageEl)
    expect(w.find('.ai-pane').element).toBe(chatEl)
  })

  it('turning AI on later does not remount the page', async () => {
    const { w, stubs } = track(mountWith(DefaultLayout, { slots: page, ai: { site: true, enabled: false } }))
    const pageEl = w.find('.page').element
    stubs.$session.ai.enabled = true
    await flushPromises()
    expect(w.find('aside').exists()).toBe(true)
    expect(w.find('.page').element).toBe(pageEl)
    stubs.$session.ai.enabled = false
    await flushPromises()
    expect(w.find('aside').exists()).toBe(false)
    expect(w.find('.page').element).toBe(pageEl)
  })

  it('phone: sheet or drawer; it stays open on navigation; the folder drawer closes it', async () => {
    const win = fakeWindow({ narrow: true, portrait: true })
    initAside(win)
    initSidebar(fakeWindow({ narrow: true }))
    const { w, route } = track(mountWith(DefaultLayout, { slots: page }))
    expect(w.find('aside').classes()).toContain('core-aside--closed')
    expect(w.find('.core-aside__sep').exists()).toBe(false)
    aside.toggle()
    await flushPromises()
    expect(w.find('aside').classes()).toContain('core-aside--sheet')
    win.turn(false)
    await flushPromises()
    expect(w.find('aside').classes()).toContain('core-aside--drawer')
    route.fullPath = '/message?folder=INBOX&uid=4' // a citation opens the reader
    await flushPromises()
    expect(aside.visible).toBe(true)
    sidebar.toggle()
    await flushPromises()
    expect(aside.visible).toBe(false)
    expect(w.find('aside').classes()).toContain('core-aside--closed')
  })
})

describe('the pane\'s own Collapse', () => {
  // A pane whose Collapse button emits collapse, as the AI pane does.
  const Collapsible = defineComponent({
    name: 'CollapsiblePane',
    emits: ['collapse'],
    render() { return h('div', { class: 'ai-pane' }, [h('span', { class: 'collapse', tabindex: 0, onClick: () => this.$emit('collapse') }, 'Collapse')]) }
  })
  // A focusable toggle, like the kit button's own button element.
  const Shell = defineComponent({
    components: { CoreTopBar, DefaultLayout },
    render: () => h('div', [h(CoreTopBar), h(DefaultLayout, null, { default: () => h('div', { class: 'page' }) })])
  })

  function mountShell() {
    const stubs = createPluginStubs({ reactive, messages: coreMessages, ai: { site: true, enabled: true } })
    const registry = createRegistry({ reactive, markRaw })
    registry.registerAside(entry({ component: Collapsible }))
    const BmButton = defineComponent({
      name: 'BmButton',
      props: ['icon', 'label', 'title', 'pressed', 'busy', 'to'],
      emits: ['click'],
      setup: (p, { emit }) => () => h('button', { type: 'button', title: p.title, onClick: e => emit('click', e) }, p.label)
    })
    const NuxtLink = defineComponent({ props: ['to'], setup: (p, { slots: s }) => () => h('a', { href: p.to }, s.default?.()) })
    const route = reactive({ path: '/', fullPath: '/', params: {}, meta: {} })
    const w = mount(Shell, {
      attachTo: document.body,
      global: {
        mocks: { ...stubs.globals, $registry: registry, $route: route, $router: { replace() {}, push() {} }, $config: { public: {} } },
        stubs: { ...kitStubs(), BmButton, NuxtLink },
        components: { CoreTwoPane, CoreAside, CoreTopBar }
      }
    })
    return track({ w })
  }

  it('wide: hides the pane like the toggle, remembers it, and focuses the toggle', async () => {
    const win = fakeWindow()
    initAside(win)
    const { w } = mountShell()
    expect(w.find('aside').classes()).toContain('core-aside--side')
    await w.find('.ai-pane .collapse').trigger('click')
    await flushPromises()
    expect(w.find('aside').classes()).toContain('core-aside--hidden')
    expect(win.data.get(STORAGE_KEY)).toBe('collapsed')
    const toggle = w.find(`button[aria-controls="${ASIDE_ID}"]`)
    expect(toggle.attributes('title')).toBe('Show assistant')
    expect(document.activeElement).toBe(toggle.element)
    // The toggle shows it again.
    await toggle.trigger('click')
    expect(w.find('aside').classes()).toContain('core-aside--side')
    expect(win.data.has(STORAGE_KEY)).toBe(false)
  })

  it('phone: closes the sheet without touching the session memory', async () => {
    const win = fakeWindow({ narrow: true, portrait: true })
    initAside(win)
    const { w } = mountShell()
    aside.toggle()
    await flushPromises()
    expect(w.find('aside').classes()).toContain('core-aside--sheet')
    await w.find('.ai-pane .collapse').trigger('click')
    await flushPromises()
    expect(w.find('aside').classes()).toContain('core-aside--closed')
    expect(win.data.has(STORAGE_KEY)).toBe(false)
    expect(document.activeElement).toBe(w.find(`button[aria-controls="${ASIDE_ID}"]`).element)
  })

  it('hide() never shows a hidden pane', () => {
    initAside(fakeWindow())
    aside.hide()
    aside.hide()
    expect(aside.mode).toBe('hidden')
    initAside(fakeWindow({ narrow: true }))
    aside.hide()
    expect(aside.mode).toBe('closed')
  })
})

describe('aside pane resize', () => {
  const sep = w => w.find('.core-aside__sep')

  it('a separator with its range; the stored width, else the default', () => {
    const { w } = track(mountWith(CoreAside, { props: { entry: entry(), mode: 'side' } }))
    expect(sep(w).attributes()).toMatchObject({
      role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': 'Resize the assistant pane',
      'aria-valuenow': String(ASSISTANT_WIDTH), 'aria-valuemin': String(MIN_WIDTH), 'aria-valuemax': String(MAX_WIDTH)
    })
    const stored = track(mountWith(CoreAside, { props: { entry: entry(), mode: 'side' }, prefs: { layout: { foldersWidth: 200, assistantWidth: 500 } } }))
    expect(sep(stored.w).attributes('aria-valuenow')).toBe('500')
  })

  it('keys resize at once and save layout.assistantWidth after a pause', async () => {
    vi.useFakeTimers()
    const { w, stubs } = track(mountWith(CoreAside, { props: { entry: entry(), mode: 'side' } }))
    await sep(w).trigger('keydown', { key: 'ArrowLeft' })
    await sep(w).trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    expect(sep(w).attributes('aria-valuenow')).toBe(String(ASSISTANT_WIDTH + 16 + 64))
    expect(stubs.$prefs.get('layout').assistantWidth).toBeUndefined()
    await vi.advanceTimersByTimeAsync(SAVE_DELAY)
    expect(stubs.$prefs.get('layout')).toEqual({ foldersWidth: 190, assistantWidth: ASSISTANT_WIDTH + 80 })
    await sep(w).trigger('keydown', { key: 'ArrowRight' })
    await sep(w).trigger('keydown', { key: 'Home' })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY)
    expect(stubs.$prefs.get('layout').assistantWidth).toBe(MIN_WIDTH)
    await sep(w).trigger('keydown', { key: 'End' })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY)
    expect(stubs.$prefs.get('layout').assistantWidth).toBe(MAX_WIDTH)
    await sep(w).trigger('keydown', { key: 'ArrowLeft' })
    expect(sep(w).attributes('aria-valuenow')).toBe(String(MAX_WIDTH))
  })

  it('dragging left widens the pane; the width saves after the drag', async () => {
    vi.useFakeTimers()
    const { w, stubs } = track(mountWith(CoreAside, { props: { entry: entry(), mode: 'side' } }))
    await sep(w).trigger('pointerdown', { button: 0, clientX: 800 })
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 700 }))
    await nextTick()
    expect(sep(w).attributes('aria-valuenow')).toBe(String(ASSISTANT_WIDTH + 100))
    expect(sep(w).classes()).toContain('core-aside__sep--active')
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 2000 }))
    await nextTick()
    expect(sep(w).attributes('aria-valuenow')).toBe(String(MIN_WIDTH))
    window.dispatchEvent(new MouseEvent('pointerup', {}))
    await vi.advanceTimersByTimeAsync(SAVE_DELAY)
    expect(stubs.$prefs.get('layout').assistantWidth).toBe(MIN_WIDTH)
    // After the drag, moves do nothing.
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 0 }))
    await nextTick()
    expect(sep(w).attributes('aria-valuenow')).toBe(String(MIN_WIDTH))
  })

  it('a pending width saves when the pane goes away', async () => {
    const { w, stubs } = mountWith(CoreAside, { props: { entry: entry(), mode: 'side' } })
    await sep(w).trigger('keydown', { key: 'ArrowLeft' })
    w.unmount()
    await flushPromises()
    expect(stubs.$prefs.get('layout').assistantWidth).toBe(ASSISTANT_WIDTH + 16)
  })

  it('a failed save shows a toast', async () => {
    const { w, stubs } = track(mountWith(CoreAside, { props: { entry: entry(), mode: 'side' } }))
    stubs.$prefs.set = async () => { throw Object.assign(new Error('nope'), { code: 'INTERNAL' }) }
    await sep(w).trigger('keydown', { key: 'ArrowLeft' })
    await w.vm.save()
    expect(stubs.toasts[0]).toMatchObject({ kind: 'error' })
  })

  it('only side mode has the separator', () => {
    for (const mode of ['hidden', 'sheet', 'drawer', 'closed']) {
      const { w } = track(mountWith(CoreAside, { props: { entry: entry(), mode } }))
      expect(sep(w).exists(), mode).toBe(false)
      expect(w.find('aside').classes()).toContain(`core-aside--${mode}`)
      expect(w.find('.ai-pane').exists()).toBe(true)
    }
  })
})

describe('session store ai', async () => {
  const { session, configureSession } = await import('../stores/session.js')
  const { configurePrefs, loadPrefs, prefs } = await import('../stores/prefs.js')
  const { clearStores } = await import('../stores/reset.js')
  const base = { user: 'ann@example.com', displayName: '', idleTimeout: 28800, prefs: { theme: 'boo2', language: 'en', timezone: 'UTC' } }

  it('reads ai from the summary, refresh() reloads it, sign out clears it', async () => {
    let ai = { site: true, enabled: false }
    let doc = (await import('#shared/prefs/index.js')).defaultPrefs()
    const api = createApiStub({
      'auth.login': () => ({ ...base, ai }),
      'session.get': () => ({ ...base, ai }),
      'prefs.get': () => doc,
      'prefs.put': b => (doc = b)
    })
    configureSession({ api, toLogin: async () => {} })
    configurePrefs({ api })
    clearStores()
    expect(session.ai).toEqual({ site: false, enabled: false })
    await session.login('ann@example.com', 'pw')
    expect(session.ai).toEqual({ site: true, enabled: false })
    ai = { site: true, enabled: true }
    await session.refresh()
    expect(session.ai).toEqual({ site: true, enabled: true })
    // Turning AI off in prefs hides the pane at once.
    await prefs.set('ai', { ...prefs.get('ai'), enabled: false })
    expect(session.ai.enabled).toBe(false)
    clearStores()
    expect(session.ai).toEqual({ site: false, enabled: false })
    await session.refresh() // signed out: nothing to load
    expect(session.ai.enabled).toBe(false)
    await loadPrefs().catch(() => {})
  })

  it('a summary without ai (an older server) means AI off', async () => {
    const api = createApiStub({ 'session.get': () => base, 'prefs.get': () => ({}) })
    configureSession({ api, toLogin: async () => {} })
    configurePrefs({ api })
    clearStores()
    session.checked = false
    await session.ready()
    expect(session.ai).toEqual({ site: false, enabled: false })
  })
})

describe('page context plugin', () => {
  it('provides one reactive page context store', async () => {
    globalThis.defineNuxtPlugin ??= p => p
    const plugin = (await import('../plugins/page-context.js')).default
    expect(plugin.name).toBe('core:page-context')
    const { pageContext } = plugin.setup().provide
    const { pageContext: same } = await import('../stores/page-context.js')
    expect(pageContext).toBe(same)
    pageContext.set('mail:list', { view: 'list', folder: 'INBOX', selection: [{ folder: 'INBOX', uid: 4 }] })
    expect(pageContext.snapshot()).toMatchObject({ view: 'list', folder: 'INBOX', selection: [{ folder: 'INBOX', uid: 4 }] })
    pageContext.clear('mail:list')
    expect(pageContext.view).toBe('')
  })
})
