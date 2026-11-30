// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import FilterEditor from '../components/FilterEditor.vue'
import { configureFolders, clearFolders, folders as folderStore } from '#layers/core/stores/folders.js'
import FiltersRedirect from '../pages/filters.vue'
import messages from '../messages.js'
import coreMessages from '#layers/core/messages/en.js'
import { kitStubs } from './kit-stubs.js'
import { syntheticRules } from './sieve-fake.js'

const R = [
  { field: 'tocc', value: 'fsb@fsb.example', folder: 'Lists.FSB' },
  { field: 'subject', value: '[Homebrew_PCBs]', folder: 'Lists.HomebrewPCB' }
]
const folder = (path, name, level, extra = {}) => ({
  path, name, parent: null, level, role: null, total: 0, unseen: 0, subscribed: true, noSelect: false, ...extra
})
const TREE = {
  delimiter: '.',
  folders: [
    folder('INBOX', 'INBOX', 0, { role: 'inbox' }),
    folder('Lists', 'Lists', 0, { noSelect: true }),
    folder('Lists.FSB', 'FSB', 1, { parent: 'Lists' }),
    folder('Lists.HomebrewPCB', 'HomebrewPCB', 1, { parent: 'Lists' })
  ]
}
const prefixed = (layer, m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [`${layer}.${k}`, v]))
const msgs = { ...prefixed('core', coreMessages), ...prefixed('filters', messages) }

async function setup({ get = { readOnly: false, rules: R, script: null }, put, folders = TREE } = {}) {
  const stubs = createPluginStubs({
    reactive,
    messages: msgs,
    api: {
      'filters.get': async () => get,
      'filters.put': put || (async body => ({ rules: body.rules })),
      'folders.list': async () => folders
    }
  })
  configureFolders({ api: stubs.$api })
  const router = fakeRouter()
  const w = mount(FilterEditor, { global: { mocks: { ...stubs.globals, $router: router }, stubs: kitStubs }, attachTo: document.body })
  await flushPromises()
  return { w, stubs, router }
}

// Just enough of vue-router: beforeEach guards and replace.
function fakeRouter() {
  const guards = new Set()
  return {
    guards,
    replaced: [],
    beforeEach(fn) { guards.add(fn); return () => guards.delete(fn) },
    replace(to) { this.replaced.push(to) },
    // Runs the guards like a navigation; resolves to false when one blocks it.
    async navigate(to, from) {
      for (const g of guards) if ((await g(to, from)) === false) return false
      return true
    }
  }
}

// Mounts with the given api stubs; core's folder store loads through them.
function mountWith(api) {
  const stubs = createPluginStubs({ reactive, messages: msgs, api })
  configureFolders({ api: stubs.$api })
  const w = mount(FilterEditor, { global: { mocks: { ...stubs.globals, $router: fakeRouter() }, stubs: kitStubs } })
  return { w, stubs }
}

const rowsOf = w => w.findAll('li.filter-rule:not(.is-new)')
const addRow = w => w.find('li.filter-rule.is-new')
// Fills the Add rule row and clicks Add.
async function addRule(w, { field, header, value, folder } = {}) {
  const row = addRow(w)
  if (field) await row.findAll('select')[0].setValue(field)
  if (header !== undefined) await addRow(w).find('.header input').setValue(header)
  if (value !== undefined) await addRow(w).find('.value input').setValue(value)
  if (folder) await addRow(w).findAll('select')[1].setValue(folder)
  await addRow(w).find('button[data-icon="addRule"]').trigger('click')
  await flushPromises()
}
const button = (w, icon) => w.findAll(`button[data-icon="${icon}"]`)
const puts = stubs => stubs.calls.filter(c => c.id === 'filters.put')

beforeEach(() => clearFolders())

describe('filter editor', () => {
  it('lists the rules in order', async () => {
    const { w } = await setup()
    const rows = rowsOf(w)
    expect(rows).toHaveLength(2)
    expect(rows[0].findAll('input')[0].element.value).toBe('fsb@fsb.example')
    expect(rows[1].findAll('select')[1].element.value).toBe('Lists.HomebrewPCB')
    // Every subscribed folder in tree order; a group folder shows but cannot be picked.
    const opts = rows[0].findAll('select')[1].findAll('option')
    expect(opts.map(o => o.element.value)).toEqual(['INBOX', 'Lists', 'Lists.FSB', 'Lists.HomebrewPCB'])
    expect(opts.map(o => o.element.disabled)).toEqual([false, true, false, false])
    // The Add rule row has the same folders.
    expect(addRow(w).findAll('select')[1].findAll('option').map(o => o.element.value)).toEqual(['INBOX', 'Lists', 'Lists.FSB', 'Lists.HomebrewPCB'])
    expect(w.find('.save button, button[data-icon="save"]').attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('shows a header rule on one line: header name, text and folder', async () => {
    const { w } = await setup({ get: { readOnly: false, rules: [{ field: 'header', header: 'X-Spam', value: 'Yes', folder: 'Lists.FSB' }], script: null } })
    const row = rowsOf(w)[0]
    const first = row.find('.cell.if')
    expect(first.find('select').element.value).toBe('header')
    expect(first.find('.header input').element.value).toBe('X-Spam')
    expect(row.find('.cell.contains input').element.value).toBe('Yes')
    expect(row.find('.cell.folder select').element.value).toBe('Lists.FSB')
    expect(row.find('.bm-error').exists()).toBe(false)
    w.unmount()
  })

  it('marks a stored rule that misses a part as incomplete', async () => {
    const { w } = await setup({ get: { readOnly: false, rules: [{ field: 'header', value: 'Yes', folder: 'Lists.FSB' }, R[1]], script: null } })
    expect(rowsOf(w)[0].classes()).toContain('has-error')
    expect(rowsOf(w)[0].find('.bm-error').text()).toBe('Enter a header name.')
    expect(rowsOf(w)[1].classes()).not.toContain('has-error')
    w.unmount()
  })

  it('draws the rules as a kit table: zebra rows, no lines between them', async () => {
    const { w } = await setup({ get: { readOnly: false, rules: [...R, R[0]], script: null } })
    const table = w.findComponent({ name: 'BmTable' })
    expect(table.exists()).toBe(true)
    expect(table.props('lines')).toBe(false)
    expect(table.find('li.head').classes()).toContain('bm-table__head')
    // The kit stripes every second bm-table__row; the Add rule row is not one.
    expect(rowsOf(w).map(r => r.classes().includes('bm-table__row'))).toEqual([true, true, true])
    expect(addRow(w).classes()).not.toContain('bm-table__row')
    for (const r of rowsOf(w)) expect(r.findAll('.cell').every(c => c.classes().includes('bm-table__cell'))).toBe(true)
    w.unmount()
  })

  it('gives each part of a rule its word for the phone card, hidden from screen readers', async () => {
    const { w } = await setup()
    const words = rowsOf(w)[0].findAll('.word')
    expect(words.map(s => s.text())).toEqual(['If', 'contains', 'move to'])
    for (const s of words) expect(s.attributes('aria-hidden')).toBe('true')
    w.unmount()
  })

  it('uses plain kit buttons: icon-only row actions with tooltips, no variant or size', async () => {
    const { w } = await setup()
    const buttons = w.findAllComponents(kitStubs.BmButton)
    expect(buttons.length).toBeGreaterThan(0)
    for (const b of buttons) {
      expect(b.props('variant')).toBeUndefined()
      expect(b.props('size')).toBeUndefined()
      expect(b.props('title') || b.props('label')).toBeTruthy()
    }
    for (const b of rowsOf(w)[0].findAllComponents(kitStubs.BmButton)) {
      expect(b.props('label')).toBeFalsy()
      expect(b.props('title')).toBeTruthy()
    }
    w.unmount()
  })

  it('puts Save in the options action bar', async () => {
    const bar = document.createElement('div')
    bar.id = 'bm-options-actions'
    document.body.appendChild(bar)
    try {
      const { w } = await setup()
      await flushPromises()
      expect(bar.querySelector('button[data-icon="save"]')).not.toBe(null)
      expect(w.find('.filter-editor button[data-icon="save"]').exists()).toBe(false)
      w.unmount()
    } finally {
      bar.remove()
    }
  })

  it('keeps Save above the table without an action bar', async () => {
    const { w } = await setup()
    expect(w.find('.filter-editor .filter-actions button[data-icon="save"]').exists()).toBe(true)
    w.unmount()
  })

  it('shows only the Add rule row with no rules', async () => {
    const { w } = await setup({ get: { readOnly: false, rules: [], script: null } })
    expect(rowsOf(w)).toHaveLength(0)
    expect(addRow(w).exists()).toBe(true)
    expect(w.find('.bm-empty').exists()).toBe(false)
    expect(w.find('.find').exists()).toBe(false)
    w.unmount()
  })

  it('adds, edits, reorders, removes and saves', async () => {
    const { w, stubs } = await setup()
    await addRule(w, { field: 'header', header: 'List-Id', value: 'pcb.example', folder: 'Lists.FSB' })
    expect(rowsOf(w)).toHaveLength(3)
    // The Add rule row is empty again and keeps only the folder.
    expect(addRow(w).find('.value input').element.value).toBe('')
    expect(addRow(w).findAll('select')[0].element.value).toBe('from')
    expect(addRow(w).findAll('select')[1].element.value).toBe('Lists.FSB')
    await button(rowsOf(w)[2], 'moveUp')[0].trigger('click')
    await button(rowsOf(w)[0], 'remove')[0].trigger('click')
    await button(w, 'save')[0].trigger('click')
    await flushPromises()
    const sent = puts(stubs)[0].args[0].rules
    expect(sent).toEqual([
      { field: 'header', header: 'List-Id', value: 'pcb.example', folder: 'Lists.FSB' },
      R[1]
    ])
    expect(stubs.toasts.at(-1)).toMatchObject({ kind: 'success', message: 'Saved 2 rules.' })
    expect(button(w, 'save')[0].attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('does not add a rule without text', async () => {
    const { w } = await setup()
    await addRule(w, { value: '' })
    expect(rowsOf(w)).toHaveLength(2)
    expect(addRow(w).find('.bm-error').text()).toBe('Enter the text to look for.')
    await addRow(w).find('.value input').setValue('x')
    expect(addRow(w).find('.bm-error').exists()).toBe(false)
    w.unmount()
  })

  it('marks empty parts before sending', async () => {
    const { w, stubs } = await setup()
    await rowsOf(w)[1].find('.value input').setValue('')
    await button(w, 'save')[0].trigger('click')
    await flushPromises()
    expect(puts(stubs)).toHaveLength(0)
    expect(rowsOf(w)[1].find('.bm-error').text()).toBe('Enter the text to look for.')
    expect(stubs.toasts.at(-1).kind).toBe('error')
    w.unmount()
  })

  it('shows a server error at the rule that caused it', async () => {
    const put = async () => { throw apiError('SIEVE_ERROR', 'Rule 2: bad string', 'rules[1]') }
    const { w, stubs } = await setup({ put })
    await rowsOf(w)[0].findAll('input')[0].setValue('changed')
    await button(w, 'save')[0].trigger('click')
    await flushPromises()
    const rows = rowsOf(w)
    expect(rows[1].classes()).toContain('has-error')
    expect(rows[1].find('.rule-error').text()).toBe(messages.sieveRule)
    expect(stubs.toasts.at(-1).message).toBe('Could not save: The mail server refused rule 2.')
    expect(rows[0].classes()).not.toContain('has-error')
    // editing the rule clears its error
    await rows[1].findAll('input')[0].setValue('fixed')
    expect(rowsOf(w)[1].find('.rule-error').exists()).toBe(false)
    w.unmount()
  })

  it('puts a field error on that part of the rule', async () => {
    const put = async () => { throw apiError('BAD_REQUEST', 'Enter a header name.', 'rules[0].header') }
    const { w } = await setup({ get: { readOnly: false, rules: [{ ...R[0], field: 'header', header: 'X' }], script: null }, put })
    await rowsOf(w)[0].findAll('input')[1].setValue('y')
    await button(w, 'save')[0].trigger('click')
    await flushPromises()
    expect(rowsOf(w)[0].find('.bm-error').text()).toBe('Enter a header name.')
    expect(rowsOf(w)[0].find('.value input').attributes('aria-label')).toBe('Rule 1: Contains')
    expect(addRow(w).find('.value input').attributes('aria-label')).toBe('New rule: Contains')
    w.unmount()
  })

  it('opens a script edited elsewhere read-only', async () => {
    const { w } = await setup({ get: { readOnly: true, rules: [], script: 'keep;\r\n' } })
    expect(w.find('.bm-empty').text()).toContain('changed in another program')
    expect(w.find('textarea').element.value).toBe('keep;\r\n')
    expect(w.find('textarea').attributes('readonly')).toBeDefined()
    expect(rowsOf(w)).toHaveLength(0)
    expect(button(w, 'save')).toHaveLength(0)
    expect(button(w, 'addRule')).toHaveLength(0)
    expect(addRow(w).exists()).toBe(false)
    w.unmount()
  })

  it('replaces a script edited elsewhere after a confirm', async () => {
    const { w, stubs } = await setup({ get: { readOnly: true, rules: [], script: 'keep;\r\n' } })
    expect(w.find('[role="dialog"]').exists()).toBe(false)
    await button(w, 'filters')[0].trigger('click')
    const dialog = w.find('[role="dialog"]')
    expect(dialog.text()).toContain('overwrites your old script')
    // Keep the old script: nothing changes.
    await dialog.find('button[data-icon="cancel"]').trigger('click')
    expect(w.find('[role="dialog"]').exists()).toBe(false)
    expect(w.find('textarea').exists()).toBe(true)
    // Replace: an empty editor, marked as replacing, and save is on.
    await button(w, 'filters')[0].trigger('click')
    await w.find('[role="dialog"] button[data-icon="filters"]').trigger('click')
    expect(w.find('textarea').exists()).toBe(false)
    expect(rowsOf(w)).toHaveLength(0)
    expect(w.find('.replacing').text()).toContain('overwritten when you save')
    expect(button(w, 'save')[0].attributes('disabled')).toBeUndefined()
    await addRule(w, { value: 'fsb' })
    await button(w, 'save')[0].trigger('click')
    await flushPromises()
    expect(puts(stubs)[0].args[0]).toEqual({ rules: [{ field: 'from', value: 'fsb', folder: 'Lists.FSB' }], replace: true })
    expect(w.find('.replacing').exists()).toBe(false)
    // The next save is a plain one.
    await rowsOf(w)[0].findAll('input')[0].setValue('fsb2')
    await button(w, 'save')[0].trigger('click')
    await flushPromises()
    expect(puts(stubs)[1].args[0]).toEqual({ rules: [{ field: 'from', value: 'fsb2', folder: 'Lists.FSB' }] })
    w.unmount()
  })

  it('saves an empty list when replacing', async () => {
    const { w, stubs } = await setup({ get: { readOnly: true, rules: [], script: 'keep;' } })
    await button(w, 'filters')[0].trigger('click')
    await w.find('[role="dialog"] button[data-icon="filters"]').trigger('click')
    await button(w, 'save')[0].trigger('click')
    await flushPromises()
    expect(puts(stubs)[0].args[0]).toEqual({ rules: [], replace: true })
    w.unmount()
  })

  it('adds a new rule at the end', async () => {
    const { w } = await setup()
    await addRule(w, { value: 'last@example.org' })
    expect(rowsOf(w)).toHaveLength(3)
    expect(rowsOf(w)[2].find('.value input').element.value).toBe('last@example.org')
    expect(rowsOf(w)[0].findAll('input')[0].element.value).toBe('fsb@fsb.example')
    w.unmount()
  })

  it('reloads read-only when the server says so on save', async () => {
    let n = 0
    const stubs0 = { readOnly: false, rules: R, script: null }
    const { w, stubs } = await setup({
      get: stubs0,
      put: async () => { n++; throw apiError('SIEVE_READONLY', 'Edited elsewhere.') }
    })
    stubs0.readOnly = true
    stubs0.rules = []
    stubs0.script = 'keep;'
    await rowsOf(w)[0].findAll('input')[0].setValue('x')
    await button(w, 'save')[0].trigger('click')
    await flushPromises()
    expect(n).toBe(1)
    expect(stubs.calls.filter(c => c.id === 'filters.get')).toHaveLength(2)
    expect(w.find('textarea').exists()).toBe(true)
    w.unmount()
  })

  describe('load failures end the spinner with Try again', () => {
    const withGet = get => mountWith({ 'filters.get': get, 'folders.list': async () => TREE })
    const shows = (w, text) => {
      expect(w.find('.bm-spinner').exists()).toBe(false)
      expect(w.find('.bm-empty').text()).toContain('Could not load your filters')
      expect(w.find('.bm-empty').text()).toContain(text)
      expect(button(w, 'refresh')).toHaveLength(1)
    }

    it('on a MAIL_SERVER error', async () => {
      const { w } = withGet(async () => { throw apiError('MAIL_SERVER', 'ManageSieve is down.') })
      await flushPromises()
      shows(w, coreMessages['error.MAIL_SERVER'])
      w.unmount()
    })

    it('on a 500', async () => {
      const { w } = withGet(async () => { throw apiError('INTERNAL', 'Something went wrong.') })
      await flushPromises()
      shows(w, coreMessages['error.INTERNAL'])
      w.unmount()
    })

    it('on a network error', async () => {
      const { w } = withGet(async () => { throw new TypeError('Failed to fetch') })
      await flushPromises()
      shows(w, 'Could not reach BooMail.')
      w.unmount()
    })

    it('when the server never answers, after 20 s, and aborts the request', async () => {
      vi.useFakeTimers()
      try {
        let signal
        const { w } = withGet((opts) => { signal = opts.signal; return new Promise(() => {}) })
        await flushPromises()
        expect(w.find('.bm-spinner').exists()).toBe(true)
        await vi.advanceTimersByTimeAsync(19000)
        expect(w.find('.bm-spinner').exists()).toBe(true)
        await vi.advanceTimersByTimeAsync(1500)
        await flushPromises()
        shows(w, 'The filter service did not answer. Try again in a minute.')
        expect(signal.aborted).toBe(true)
        w.unmount()
      } finally {
        vi.useRealTimers()
      }
    })

    it('loads on Try again', async () => {
      let n = 0
      const { w, stubs } = withGet(async () => {
        if (++n === 1) throw apiError('MAIL_SERVER', 'ManageSieve is down.')
        return { readOnly: false, rules: R, script: null }
      })
      await flushPromises()
      shows(w, coreMessages['error.MAIL_SERVER'])
      await button(w, 'refresh')[0].trigger('click')
      await flushPromises()
      expect(w.find('.bm-empty').exists()).toBe(false)
      expect(rowsOf(w)).toHaveLength(2)
      expect(stubs.calls.filter(c => c.id === 'filters.get')).toHaveLength(2)
      w.unmount()
    })

    it('opens without the folder list, says so, and loads it on Try again', async () => {
      vi.useFakeTimers()
      try {
        let n = 0
        const { w, stubs } = mountWith({
          'filters.get': async () => ({ readOnly: false, rules: R, script: null }),
          'folders.list': () => (++n === 1 ? new Promise(() => {}) : Promise.resolve(TREE))
        })
        await vi.advanceTimersByTimeAsync(20500)
        await flushPromises()
        expect(rowsOf(w)).toHaveLength(2)
        // The rules' own folders are still in the menu.
        expect(rowsOf(w)[0].findAll('select')[1].element.value).toBe('Lists.FSB')
        expect(w.find('.folders-error').text()).toContain('Could not load your folders')
        await w.find('.folders-error button').trigger('click')
        await flushPromises()
        expect(w.find('.folders-error').exists()).toBe(false)
        expect(addRow(w).findAll('select')[1].findAll('option')).toHaveLength(4)
        expect(stubs.calls.filter(c => c.id === 'folders.list')).toHaveLength(2)
        w.unmount()
      } finally {
        vi.useRealTimers()
      }
    })

    it('uses the folder tree already loaded by the mail view', async () => {
      const { w, stubs } = mountWith({ 'filters.get': async () => ({ readOnly: false, rules: R, script: null }), 'folders.list': async () => TREE })
      await flushPromises()
      expect(stubs.calls.filter(c => c.id === 'folders.list')).toHaveLength(1)
      w.unmount()
      expect(folderStore.loaded).toBe(true)
      const again = mountWith({ 'filters.get': async () => ({ readOnly: false, rules: R, script: null }), 'folders.list': async () => TREE })
      await flushPromises()
      expect(again.stubs.calls.filter(c => c.id === 'folders.list')).toHaveLength(0)
      expect(addRow(again.w).findAll('select')[1].findAll('option')).toHaveLength(4)
      again.w.unmount()
    })
  })

  it('shows a save that never answers as an error, after the deadline', async () => {
    vi.useFakeTimers()
    try {
      const { w, stubs } = await setup({ put: () => new Promise(() => {}) })
      await rowsOf(w)[0].findAll('input')[0].setValue('x')
      await button(w, 'save')[0].trigger('click')
      await vi.advanceTimersByTimeAsync(76000)
      await flushPromises()
      expect(stubs.toasts.at(-1)).toMatchObject({ kind: 'error', message: 'Could not save: The filter service did not answer. Try again in a minute.' })
      expect(button(w, 'save')[0].attributes('disabled')).toBeUndefined()
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders 1,700 rules a page at a time, and finds rules', async () => {
    const rules = syntheticRules(1700)
    const t0 = performance.now()
    const { w } = await setup({ get: { readOnly: false, rules, script: null } })
    expect(rowsOf(w)).toHaveLength(200)
    expect(performance.now() - t0).toBeLessThan(15000)
    await button(w, 'expand')[0].trigger('click')
    expect(rowsOf(w)).toHaveLength(400)
    await w.find('.find input').setValue('list-1650@')
    expect(rowsOf(w)).toHaveLength(1)
    expect(rowsOf(w)[0].attributes('data-index')).toBe('1650')
    w.unmount()
  }, 30000)

  it('shows an error in rule 1,650 even when it is not on screen', async () => {
    const rules = syntheticRules(1700)
    const put = async () => { throw apiError('SIEVE_ERROR', 'Rule 1650: bad', 'rules[1649]') }
    const { w } = await setup({ get: { readOnly: false, rules, script: null }, put })
    await rowsOf(w)[0].findAll('input')[0].setValue('x')
    await button(w, 'save')[0].trigger('click')
    await flushPromises()
    const bad = w.find('li.has-error')
    expect(bad.attributes('data-index')).toBe('1649')
    expect(bad.find('.rule-error').text()).toBe(messages.sieveRule)
    w.unmount()
  }, 30000)

  it('asks before leaving with unsaved changes', async () => {
    const { w, router } = await setup()
    const away = { path: '/options/display' }, here = { path: '/options/filters' }
    expect(router.guards.size).toBe(1)
    expect(await router.navigate(away, here)).toBe(true)
    await button(rowsOf(w)[0], 'remove')[0].trigger('click')
    // Keep editing.
    let nav = router.navigate(away, here)
    await flushPromises()
    expect(w.find('[role="dialog"]').exists()).toBe(true)
    await w.find('[role="dialog"] button[data-icon="cancel"]').trigger('click')
    expect(await nav).toBe(false)
    expect(w.find('[role="dialog"]').exists()).toBe(false)
    // A query change on the same panel is not leaving.
    expect(await router.navigate({ path: '/options/filters' }, here)).toBe(true)
    // Leave without saving.
    nav = router.navigate(away, here)
    await flushPromises()
    await w.find('[role="dialog"] button[data-icon="discard"]').trigger('click')
    expect(await nav).toBe(true)
    w.unmount()
    expect(router.guards.size).toBe(0)
  })
})

describe('/filters', () => {
  it('redirects to the Filters panel in Options', () => {
    const router = fakeRouter()
    mount(FiltersRedirect, { global: { mocks: { $router: router } } })
    expect(router.replaced).toEqual(['/options/filters'])
  })

})
