// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount as vtuMount, flushPromises } from '@vue/test-utils'
import { OPTIONS_ACTIONS } from '#shared/registries.js'
import { reactive, defineComponent, h, isReactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { kitStubs } from './kit-stubs.js'
import { installOptions, PANELS, NAV } from '../panels.js'
import OptionsPage, { NAMES_KEY } from '../pages/options/[panel].vue'
import OptionsIndex from '../pages/options/index.vue'

// Panels teleport into the host's action bar, found by id in the document,
// so the host is attached to the document.
const mounted = []
const mount = (c, opts) => {
  const w = vtuMount(c, { attachTo: document.body, ...opts })
  mounted.push(w)
  return w
}
afterEach(() => {
  while (mounted.length) mounted.pop().unmount()
  document.body.innerHTML = ''
})

function setup(panel) {
  const stubs = createPluginStubs({ reactive })
  installOptions(stubs.globals)
  const router = { push: vi.fn(), replace: vi.fn() }
  const $route = reactive({ params: { panel } })
  const global = { mocks: { ...stubs.globals, $router: router, $route }, stubs: kitStubs }
  return { stubs, router, $route, global }
}

describe('installOptions', () => {
  it('registers the nav item and three panels with valid entries', () => {
    const { stubs } = setup('compose')
    expect(stubs.$registry.nav).toEqual([{ ...NAV, layer: 'options' }])
    expect(NAV.to).toBe('/options/general')
    expect(stubs.$registry.optionsPanels.map(p => p.id)).toEqual(['general', 'compose', 'display'])
    expect(stubs.$t('options.generalTab')).toBe('General')
    expect(stubs.$t('options.displayTab')).toBe('Messages')
    expect(stubs.$registry.optionsPanels.every(p => p.layer === 'options')).toBe(true)
    expect(stubs.$t('options.nav')).toBe('Options')
    for (const p of PANELS) expect(stubs.$t(p.label)).not.toBe(p.label)
  })
  it('keeps panel components out of reactivity', () => {
    const { stubs } = setup('identities')
    for (const p of stubs.$registry.optionsPanels) expect(isReactive(p.component)).toBe(false)
  })
})

describe('options page', () => {
  it('orders sections from every layer', async () => {
    const { stubs, global } = setup('theme')
    const other = (id, layer, order) => {
      const c = defineComponent({ name: `P${order}`, render: () => h('p', { class: `panel-${id}` }, id) })
      stubs.$registry.registerOptionsPanel({ id, layer, label: `${layer}.tab`, icon: 'options', component: c, order })
    }
    other('theme', 'themes', 20)
    other('folders', 'folders', 350)
    other('filters', 'filters', 360)
    other('password', 'password', 900)
    const w = mount(OptionsPage, { global })
    expect(w.findAll('[role=tab]').map(t => t.attributes('data-tab'))).toEqual([
      'general', 'theme', 'compose', 'display', 'folders', 'filters', 'password'
    ])
    expect(w.find('[role=tab][aria-selected=true]').attributes('data-tab')).toBe('theme')
    expect(w.find('.panel-theme').exists()).toBe(true)
  })

  it('leaves out sections of layers that are not built', () => {
    const { global } = setup('compose')
    const w = mount(OptionsPage, { global })
    const ids = w.findAll('[role=tab]').map(t => t.attributes('data-tab'))
    expect(ids).not.toContain('folders')
    expect(ids).not.toContain('filters')
    expect(ids).not.toContain('password')
  })

  it('renders the panel for the route and goes to another on tab click', async () => {
    const { global, router, $route } = setup('compose')
    const w = mount(OptionsPage, { global })
    expect(w.find('.options-compose').exists()).toBe(true)
    await w.find('[data-tab=display]').trigger('click')
    expect(router.push).toHaveBeenCalledWith('/options/display')
    $route.params.panel = 'display'
    await w.vm.$nextTick()
    expect(w.find('.options-display').exists()).toBe(true)
  })

  it('shows the first section for an unknown panel and fixes the address', () => {
    const { global, router } = setup('nope')
    const w = mount(OptionsPage, { global })
    expect(w.find('.options-general').exists()).toBe(true)
    expect(w.find('[role=tab][aria-selected=true]').attributes('data-tab')).toBe('general')
    expect(router.replace).toHaveBeenCalledWith('/options/general')
  })

  it('sends old ids to their new sections', () => {
    const { stubs, global, router } = setup('identities')
    const w = mount(OptionsPage, { global })
    expect(w.find('.options-compose').exists()).toBe(true)
    expect(router.replace).toHaveBeenCalledWith('/options/compose')
    const Folders = defineComponent({ name: 'F', render: () => h('p', { class: 'folders-panel' }) })
    stubs.$registry.registerOptionsPanel({ id: 'folders', layer: 'folders', label: 'folders.tab', icon: 'folders', component: Folders, order: 350 })
    const g2 = { ...global, mocks: { ...global.mocks, $route: reactive({ params: { panel: 'folder-display' } }) } }
    const w2 = mount(OptionsPage, { global: g2 })
    expect(w2.find('.folders-panel').exists()).toBe(true)
    expect(router.replace).toHaveBeenCalledWith('/options/folders')
  })

  it('has a header row with the section title and the action bar, above the scrolling body', async () => {
    const { global } = setup('display')
    const w = mount(OptionsPage, { global })
    await flushPromises()
    const head = w.find('.options-head')
    expect(head.find('.section-title').text()).toBe('Messages')
    const bar = head.find(`#${OPTIONS_ACTIONS}`)
    expect(bar.findAll('button').map(b => b.attributes('data-icon'))).toEqual(['save', 'cancel'])
    expect(w.find('.options-body').find(`#${OPTIONS_ACTIONS}`).exists()).toBe(false)
    expect(w.find('.options-body .options-display').exists()).toBe(true)
  })

  it('has a section-name toggle for phones that lasts for the browser session', async () => {
    sessionStorage.removeItem(NAMES_KEY)
    const { global } = setup('display')
    const w = mount(OptionsPage, { global })
    const toggle = () => w.find('.options-top .names-toggle')
    expect(toggle().attributes('title')).toBe('Show section names')
    expect(toggle().attributes('data-icon')).toBe('next')
    expect(w.classes()).not.toContain('options-page--names')
    await toggle().trigger('click')
    expect(w.classes()).toContain('options-page--names')
    expect(toggle().attributes('title')).toBe('Hide section names')
    expect(sessionStorage.getItem(NAMES_KEY)).toBe('1')
    // A new options page in the same session starts with the names shown.
    const again = mount(OptionsPage, { global })
    expect(again.classes()).toContain('options-page--names')
    await toggle().trigger('click')
    expect(sessionStorage.getItem(NAMES_KEY)).toBe(null)
  })

  it('sends /options/notifications to General', () => {
    const { global, router } = setup('notifications')
    const w = mount(OptionsPage, { global })
    expect(w.find('.options-general').exists()).toBe(true)
    expect(router.replace).toHaveBeenCalledWith('/options/general')
  })

  it('sends /options/columns to Messages', () => {
    const { global, router } = setup('columns')
    const w = mount(OptionsPage, { global })
    expect(w.find('.options-display .column-list').exists()).toBe(true)
    expect(router.replace).toHaveBeenCalledWith('/options/display')
  })

  it('shows the first section when an old id points to a layer that is not built', () => {
    const { global, router } = setup('folder-display')
    mount(OptionsPage, { global })
    expect(router.replace).toHaveBeenCalledWith('/options/general')
  })

  it('shows an empty state when no panel is registered', () => {
    const stubs = createPluginStubs({ reactive })
    const global = { mocks: { ...stubs.globals, $router: { push: vi.fn(), replace: vi.fn() }, $route: { params: { panel: 'x' } } }, stubs: kitStubs }
    const w = mount(OptionsPage, { global })
    expect(w.find('.bm-empty-state').exists()).toBe(true)
  })

  it('sends /options to the first panel', () => {
    const { global, router } = setup()
    mount(OptionsIndex, { global })
    expect(router.replace).toHaveBeenCalledWith('/options/general')
  })
})
