// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, markRaw, h, defineComponent } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import { kitStubs } from './kit-stubs.js'
import messages from '../messages/en.js'
import LoginPage, { errorText } from '../pages/login.vue'
import CoreTopBar from '../components/CoreTopBar.vue'
import CoreTwoPane, { SAVE_DELAY } from '../components/CoreTwoPane.vue'
import CoreToasts from '../components/CoreToasts.vue'
import App, { layoutFor } from '../app.vue'
import DefaultLayout from '../layouts/default.vue'
import BareLayout from '../layouts/bare.vue'
import { href } from '#shared/routes.js'
import { createToast } from '../lib/toast.js'
import { createRegistry } from '../lib/registry.js'

const coreMessages = Object.fromEntries(Object.entries(messages).map(([k, v]) => [`core.${k}`, v]))

const NuxtLink = defineComponent({
  name: 'NuxtLink',
  props: ['to', 'activeClass'],
  setup(props, { slots }) { return () => h('a', { href: props.to, class: 'nuxt-link' }, slots.default?.()) }
})

function setup({ path = '/', config = { public: { appName: 'Example Mail', logo: '' } }, stubs: extra = {}, ...opts } = {}) {
  const stubs = createPluginStubs({ reactive, messages: coreMessages, ...opts })
  const router = { replace: vi.fn(async () => {}), push: vi.fn(async () => {}) }
  const global = {
    mocks: { ...stubs.globals, $router: router, $route: { path, params: {} }, $config: config },
    stubs: { ...kitStubs(), NuxtLink, NuxtPage: { render: () => h('div', { class: 'page' }) }, ...extra }
  }
  return { stubs, router, global }
}

describe('login page', () => {
  it('shows the install name and the right autocomplete fields', () => {
    const { global } = setup()
    const w = mount(LoginPage, { global })
    expect(w.find('h1').text()).toBe('Sign in')
    expect(w.find('.brand .core-brand__name').text()).toBe('Example Mail')
    const inputs = w.findAllComponents({ name: 'BmInput' })
    expect(inputs.map(i => i.props('autocomplete'))).toEqual(['username', 'current-password'])
    expect(inputs.map(i => i.props('type'))).toEqual(['text', 'password'])
    expect(inputs[0].props()).toMatchObject({ label: 'User name', hint: 'Or your full email address' })
    const button = w.findComponent({ name: 'BmButton' })
    expect(button.props()).toMatchObject({ icon: 'signIn', type: 'submit', label: 'Sign in' })
  })

  it('shows the top bar brand: the ghost icon and BooMail when the install sets no name', () => {
    const { global } = setup({ config: { public: {} } })
    const brand = mount(LoginPage, { global }).findComponent({ name: 'CoreBrand' })
    expect(brand.findComponent({ name: 'BmIcon' }).props('name')).toBe('brand')
    expect(brand.find('.core-brand__name').text()).toBe('BooMail')
  })

  it('shows the logo when the install has one', () => {
    const { global } = setup({ config: { public: { appName: 'X', logo: '/logo.svg' } } })
    const brand = mount(LoginPage, { global }).findComponent({ name: 'CoreBrand' })
    expect(brand.find('img.core-brand__logo').attributes('src')).toBe('/logo.svg')
    expect(brand.findComponent({ name: 'BmIcon' }).exists()).toBe(false)
  })

  it('asks for both fields', async () => {
    const { global, stubs } = setup()
    const login = vi.spyOn(stubs.$session, 'login')
    const w = mount(LoginPage, { global })
    await w.find('form').trigger('submit')
    expect(login).not.toHaveBeenCalled()
    expect(w.text()).toContain('Enter your user name or email address.')
    expect(w.text()).toContain('Enter your password.')
  })

  it('signs in and replaces the route with the mail view', async () => {
    const { global, stubs, router } = setup()
    stubs.$session.loggedIn = false
    const login = vi.spyOn(stubs.$session, 'login')
    const w = mount(LoginPage, { global })
    const [email, password] = w.findAllComponents({ name: 'BmInput' })
    await email.vm.$emit('update:modelValue', ' Joe@Example.com ')
    await password.vm.$emit('update:modelValue', 'pw')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(login).toHaveBeenCalledWith('Joe@Example.com', 'pw')
    expect(router.replace).toHaveBeenCalledWith('/')
  })

  it.each([
    ['AUTH_FAILED', 'Wrong address or password.'],
    ['RATE_LIMITED', 'Too many tries. Wait five minutes and try again.'],
    ['MAIL_SERVER', 'The mail server did not answer. Try again in a minute.']
  ])('explains %s', async (code, text) => {
    const { global, stubs, router } = setup()
    stubs.$session.login = async () => { throw apiError(code) }
    const w = mount(LoginPage, { global })
    const [email, password] = w.findAllComponents({ name: 'BmInput' })
    await email.vm.$emit('update:modelValue', 'a@b.co')
    await password.vm.$emit('update:modelValue', 'x')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('[role=alert]').text()).toBe(text)
    expect(router.replace).not.toHaveBeenCalled()
  })
})

describe('login error text', () => {
  it('shows its own text for a mail server error, such as the connection limit', () => {
    const t = k => coreMessages[k]
    expect(errorText({ code: 'MAIL_SERVER', message: 'Too many open connections to the mail server for this account.' }, t))
      .toBe(coreMessages['core.tooManyConnections'])
    expect(errorText({ code: 'MAIL_SERVER', message: 'MAIL_SERVER' }, t)).toBe(coreMessages['core.serverDown'])
    expect(errorText({ code: 'AUTH_FAILED', message: 'x' }, t)).toBe(coreMessages['core.loginFailed'])
  })
})

describe('top bar', () => {
  it('shows the name, nav items from the registry, the user and Sign out', async () => {
    const { global, stubs } = setup()
    stubs.$t.add('mail', { nav: 'Mail' })
    stubs.$registry.registerNav({ id: 'options', layer: 'options', label: 'options.nav', icon: 'options', to: '/options/display', order: 900 })
    stubs.$registry.registerNav({ id: 'mail', layer: 'mail', label: 'mail.nav', icon: 'folders', to: '/', order: 10 })
    const w = mount(CoreTopBar, { global })
    expect(w.find('.core-brand__name').text()).toBe('Example Mail')
    // Nav items are kit buttons with to: links with the one button look.
    const links = w.findAllComponents({ name: 'BmButton' }).filter(b => b.classes('nav-item'))
    expect(links.map(l => l.props('to'))).toEqual(['/', '/options/display'])
    expect(links[0].props()).toMatchObject({ icon: 'folders', label: 'Mail' })
    expect(w.find('.nav a').exists()).toBe(false)
    expect(w.find('.address').text()).toBe('test@example.com')
    const out = w.findAllComponents({ name: 'BmButton' }).at(-1)
    expect(out.props()).toMatchObject({ icon: 'signOut', label: 'Sign out' })
  })

  it('shows the letter icon and BooMail top left, linking to the inbox', () => {
    const { global } = setup({ config: { public: {} } })
    const w = mount(CoreTopBar, { global })
    const brand = w.find('a.brand')
    expect(brand.attributes('href')).toBe('/')
    expect(brand.attributes('title')).toBe('Go to your inbox')
    expect(brand.findComponent({ name: 'BmIcon' }).props('name')).toBe('brand')
    expect(brand.find('.core-brand__name').text()).toBe('BooMail')
    // The brand comes first in the bar.
    expect(w.find('.top-bar').element.firstElementChild).toBe(brand.element)
  })

  it('a configured logo replaces the icon; a configured name replaces BooMail', () => {
    const { global } = setup({ config: { public: { appName: 'Example Mail', logo: '/logo.svg' } } })
    const brand = mount(CoreTopBar, { global }).find('a.brand')
    expect(brand.find('img.core-brand__logo').attributes('src')).toBe('/logo.svg')
    expect(brand.findComponent({ name: 'BmIcon' }).exists()).toBe(false)
    expect(brand.find('.core-brand__name').text()).toBe('Example Mail')
  })

  it('renders a registered nav component instead of a link', () => {
    const SearchBox = defineComponent({ name: 'SearchBox', render: () => h('div', { class: 'search-box' }) })
    const { global, stubs } = setup()
    global.components = { SearchBox }
    stubs.$registry.registerNav({ id: 'search', layer: 'search', label: 'search.nav', icon: 'search', to: '/search', component: 'SearchBox' })
    stubs.$registry.registerNav({ id: 'gone', layer: 'x', label: 'x.nav', icon: 'search', to: '/x', component: 'NotThere' })
    const w = mount(CoreTopBar, { global })
    expect(w.find('.search-box').exists()).toBe(true)
    expect(w.findAllComponents({ name: 'BmButton' }).filter(b => b.classes('nav-item')).map(l => l.props('to'))).toEqual(['/x'])
  })

  it('presses the nav button of the open section', () => {
    const { global, stubs } = setup({ path: '/options/display' })
    stubs.$registry.registerNav({ id: 'compose', layer: 'compose', label: 'compose.nav', icon: 'compose', to: '/compose', order: 10 })
    stubs.$registry.registerNav({ id: 'options', layer: 'options', label: 'options.nav', icon: 'options', to: '/options/compose', order: 900 })
    const w = mount(CoreTopBar, { global })
    const nav = w.findAllComponents({ name: 'BmButton' }).filter(b => b.classes('nav-item'))
    expect(nav.map(b => b.props('pressed'))).toEqual([false, true])
  })

  it('marks the bar so its buttons show icons only on a phone, with no own button styles', () => {
    const { global } = setup()
    const w = mount(CoreTopBar, { global })
    expect(w.find('.top-bar').classes()).toContain('bm-compact-on-phone')
    const out = w.findAllComponents({ name: 'BmButton' }).at(-1)
    expect(out.props('variant')).toBeUndefined()
  })

  it('Sign out calls $session.logout', async () => {
    const { global, stubs } = setup()
    const logout = vi.spyOn(stubs.$session, 'logout')
    const w = mount(CoreTopBar, { global })
    await w.findAllComponents({ name: 'BmButton' }).at(-1).vm.$emit('click')
    await flushPromises()
    expect(logout).toHaveBeenCalled()
  })
})

describe('two-pane layout', () => {
  const mountPane = (global, slots = {}) => mount(CoreTwoPane, { global, slots: { folders: '<p class="f">F</p>', default: '<p class="m">M</p>', ...slots } })

  it('puts the folder pane left and the routed view right, with no reader slot', () => {
    const { global } = setup()
    const w = mountPane(global)
    const split = w.findComponent({ name: 'BmSplitPane' })
    expect(split.props('sizes')).toEqual([190])
    expect(split.props('min')).toBe(120)
    // The drawer on a phone takes the same width (CSS, at most 85%).
    expect(w.attributes('style')).toContain('--bm-folders-width: 190px')
    expect(w.find('.slot-pane1 .f').exists()).toBe(true)
    expect(w.find('.slot-pane2 .m').exists()).toBe(true)
    expect(w.find('.slot-pane3').exists()).toBe(false)
  })

  it('shows a resize at once and saves it once, after the last change', async () => {
    vi.useFakeTimers()
    try {
      const { global, stubs } = setup()
      const set = vi.spyOn(stubs.$prefs, 'set')
      const w = mountPane(global)
      const split = w.findComponent({ name: 'BmSplitPane' })
      await split.vm.$emit('update:sizes', [206])
      await split.vm.$emit('update:sizes', [222.4]) // a second key press
      expect(split.props('sizes')).toEqual([222])
      expect(set).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(SAVE_DELAY)
      expect(set).toHaveBeenCalledTimes(1)
      expect(stubs.$prefs.get('layout')).toEqual({ foldersWidth: 222 })
      await split.vm.$emit('update:sizes', [5000])
      await vi.advanceTimersByTimeAsync(SAVE_DELAY)
      expect(stubs.$prefs.get('layout').foldersWidth).toBe(800)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a width set by dragging survives a remount with the same prefs', async () => {
    const { global, stubs } = setup()
    const first = mountPane(global)
    await first.findComponent({ name: 'BmSplitPane' }).vm.$emit('update:sizes', [333])
    first.unmount() // before the save delay: the pending width is saved now
    await flushPromises()
    expect(stubs.$prefs.get('layout').foldersWidth).toBe(333)
    const again = mountPane(global)
    expect(again.findComponent({ name: 'BmSplitPane' }).props('sizes')).toEqual([333])
  })

  it('follows prefs that load or change later', async () => {
    const { global, stubs } = setup()
    const w = mountPane(global)
    await stubs.$prefs.set('layout', { foldersWidth: 260 })
    await flushPromises()
    expect(w.findComponent({ name: 'BmSplitPane' }).props('sizes')).toEqual([260])
  })
})

describe('toasts', () => {
  it('renders $toast items with BmToast and runs actions', async () => {
    const { global } = setup()
    const toast = createToast({ reactive })
    global.mocks.$toast = toast
    const run = vi.fn()
    toast('Moved 3 messages to Lists.IEEE', { kind: 'success', action: { label: 'Undo', icon: 'cancel', run } })
    const w = mount(CoreToasts, { global })
    const t = w.findComponent({ name: 'BmToast' })
    expect(t.props()).toMatchObject({ message: 'Moved 3 messages to Lists.IEEE', kind: 'success', actionLabel: 'Undo', actionIcon: 'cancel' })
    await t.vm.$emit('action')
    await flushPromises()
    expect(run).toHaveBeenCalled()
    expect(w.findAllComponents({ name: 'BmToast' })).toHaveLength(0)
  })
})

describe('app shell', () => {
  const Bar = { render: () => h('header', { class: 'bar' }) }
  // NuxtLayout stand-in: renders the layout named by the name prop.
  const NuxtLayout = defineComponent({
    props: ['name'],
    setup(props, { slots }) {
      return () => h({ default: DefaultLayout, bare: BareLayout }[props.name], null, { default: () => slots.default?.() })
    }
  })
  const mountApp = (path, meta = {}) => {
    const s = setup({ path, stubs: { CoreTopBar: Bar, CoreToasts: true, NuxtLayout } })
    s.global.mocks.$route.meta = meta
    return mount(App, { global: s.global })
  }

  it('shows the top bar when signed in, not on /login', () => {
    expect(mountApp('/').find('.bar').exists()).toBe(true)
    expect(mountApp('/').find('.page').exists()).toBe(true)
    expect(mountApp('/login').find('.bar').exists()).toBe(false)
  })

  it('shows only the page on the print view', () => {
    const w = mountApp(href('print', { folder: 'INBOX', uid: 4 }).split('?')[0])
    expect(w.find('.bar').exists()).toBe(false)
    expect(w.find('.layout-bare .page').exists()).toBe(true)
  })

  it('follows page meta: layout bare or false hides the chrome', () => {
    expect(mountApp('/anything', { layout: 'bare' }).find('.bar').exists()).toBe(false)
    expect(mountApp('/anything', { layout: false }).find('.bar').exists()).toBe(false)
    expect(mountApp('/anything', {}).find('.bar').exists()).toBe(true)
  })

  it('layoutFor picks the layout', () => {
    expect(layoutFor({ path: '/message/print', meta: {} })).toBe('bare')
    expect(layoutFor({ path: '/login', meta: {} })).toBe('bare')
    expect(layoutFor({ path: '/', meta: {} })).toBe('default')
    expect(layoutFor({ path: '/', meta: { layout: 'bare' } })).toBe('bare')
    expect(layoutFor({ path: '/', meta: { layout: 'wide' } })).toBe('wide')
    expect(layoutFor(undefined)).toBe('default')
  })
})

describe('sidebar on every page', () => {
  const Bar = { render: () => h('header', { class: 'bar' }) }
  const Folders = defineComponent({ name: 'FolderSide', render: () => h('nav', { class: 'folder-side' }, 'Folders') })
  const NuxtLayout = defineComponent({
    props: ['name'],
    setup(props, { slots }) {
      return () => h({ default: DefaultLayout, bare: BareLayout }[props.name], null, { default: () => slots.default?.() })
    }
  })

  // The app with a real registry, a route that can change, and pages that
  // show their path.
  function mountApp(path, { sidebar = true, prefs } = {}) {
    const s = setup({ stubs: { CoreTopBar: Bar, CoreToasts: true, NuxtLayout }, prefs })
    const route = reactive({ path, params: {}, meta: {} })
    const registry = createRegistry({ reactive, markRaw })
    if (sidebar) registry.registerSidebar({ id: 'folders', layer: 'mail', component: Folders, order: 10 })
    s.global.mocks.$route = route
    s.global.mocks.$registry = registry
    s.global.components = { CoreTwoPane }
    s.global.stubs.NuxtPage = { render: () => h('div', { class: 'page' }, route.path) }
    const w = mount(App, { global: s.global })
    return { w, route, stubs: s.stubs, registry }
  }

  it.each(['/', '/message', '/options/display', '/compose', '/folders'])('shows the sidebar left of the page on %s', path => {
    const { w } = mountApp(path)
    expect(w.find('.slot-pane1 .folder-side').exists()).toBe(true)
    expect(w.find('.slot-pane2 .page').text()).toBe(path)
    expect(w.findAllComponents({ name: 'BmSplitPane' })).toHaveLength(1)
  })

  it('has no left pane and no splitter without a registered sidebar', () => {
    const { w } = mountApp('/options/display', { sidebar: false })
    expect(w.findComponent({ name: 'BmSplitPane' }).exists()).toBe(false)
    expect(w.find('.folder-side').exists()).toBe(false)
    expect(w.find('.bm-main > .page').exists()).toBe(true)
  })

  it('bare pages (login, print) have none', () => {
    for (const path of ['/login', '/message/print']) {
      const { w } = mountApp(path)
      expect(w.find('.folder-side').exists(), path).toBe(false)
      expect(w.findComponent({ name: 'BmSplitPane' }).exists(), path).toBe(false)
      expect(w.find('.layout-bare .page').exists(), path).toBe(true)
    }
  })

  it('shows no sidebar when signed out', () => {
    const s = mountApp('/')
    s.stubs.$session.loggedIn = false
    return flushPromises().then(() => expect(s.w.find('.folder-side').exists()).toBe(false))
  })

  it('the lowest order wins', () => {
    const { w, registry } = mountApp('/compose')
    registry.registerSidebar({ id: 'other', layer: 'x', component: { render: () => h('div', { class: 'other' }) }, order: 900 })
    expect(registry.sidebar.id).toBe('folders')
    expect(w.find('.other').exists()).toBe(false)
    expect(() => registry.registerSidebar({ id: 'bad', layer: 'x' })).toThrow(/Bad sidebar entry/)
  })

  it('keeps the pane and its width across pages and after a reload', async () => {
    const { w, route, stubs } = mountApp('/')
    const split = () => w.findComponent({ name: 'BmSplitPane' })
    await split().vm.$emit('update:sizes', [312])
    route.path = '/options/display'
    await flushPromises()
    expect(w.find('.slot-pane2 .page').text()).toBe('/options/display')
    expect(split().props('sizes')).toEqual([312])
    route.path = '/compose'
    await flushPromises()
    expect(split().props('sizes')).toEqual([312])
    w.unmount()
    await flushPromises()
    expect(stubs.$prefs.get('layout').foldersWidth).toBe(312)
    // A reload: a new app with the saved prefs.
    const again = mountApp('/compose', { prefs: { layout: { foldersWidth: stubs.$prefs.get('layout').foldersWidth } } })
    expect(again.w.findComponent({ name: 'BmSplitPane' }).props('sizes')).toEqual([312])
  })
})
