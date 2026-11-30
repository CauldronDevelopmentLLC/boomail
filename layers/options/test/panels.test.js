// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, h, defineComponent } from 'vue'
import { OPTIONS_ACTIONS } from '#shared/registries.js'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import { kitStubs } from './kit-stubs.js'
import { defaults as listDefaults } from '#shared/prefs/list.js'
import { defaults as displayDefaults } from '#shared/prefs/display.js'
import messages from '../messages.js'
import GeneralPanel from '../components/options/GeneralPanel.vue'
import DisplayPanel from '../components/options/DisplayPanel.vue'
import ComposePanel from '../components/options/ComposePanel.vue'

const tree = {
  delimiter: '.',
  folders: [
    { path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 3, unseen: 1, subscribed: true, noSelect: false },
    { path: 'INBOX.Lists', name: 'Lists', parent: 'INBOX', level: 1, role: null, total: 0, unseen: 0, subscribed: true, noSelect: true },
    { path: 'INBOX.Lists.FSB', name: 'FSB', parent: 'INBOX.Lists', level: 2, role: null, total: 5, unseen: 2, subscribed: true, noSelect: false }
  ]
}

const mounted = []
afterEach(() => {
  while (mounted.length) mounted.pop().unmount()
  document.body.innerHTML = ''
})

// Mounts a panel the way the options host does: the action bar
// (#bm-options-actions) first, then the panel, which teleports its Save and
// Undo buttons into the bar. w is the panel; w.outer is the whole host.
// before(stubs): runs before mounting, to register sections.
function setup(Comp, { prefs, api = {} } = {}, before = () => {}) {
  const stubs = createPluginStubs({ reactive, prefs, api: { 'folders.list': () => tree, ...api }, user: 'joe@example.com' })
  stubs.$t.add('options', messages)
  before(stubs)
  const Host = defineComponent({
    render: () => h('div', { class: 'host' }, [h('div', { id: OPTIONS_ACTIONS }), h('div', { class: 'body' }, [h(Comp)])])
  })
  const outer = mount(Host, { attachTo: document.body, global: { mocks: stubs.globals, stubs: kitStubs } })
  mounted.push(outer)
  const w = outer.findComponent(Comp)
  w.outer = outer
  return { w, stubs }
}

const actionButton = (w, icon) => (w.outer || w).find(`#${OPTIONS_ACTIONS}`).findAll('button').find(b => b.attributes('data-icon') === icon)
const saveButton = w => actionButton(w, 'save')
const resetButton = w => actionButton(w, 'cancel')

describe('save bar', () => {
  it('puts Save and Undo in the action bar, not in the panel', async () => {
    const { w } = setup(DisplayPanel)
    await flushPromises()
    const bar = w.outer.find(`#${OPTIONS_ACTIONS}`)
    expect(bar.findAll('button').map(b => b.attributes('data-icon'))).toEqual(['save', 'cancel'])
    expect(w.outer.find('.body').findAll('button').some(b => ['save', 'cancel'].includes(b.attributes('data-icon')))).toBe(false)
    expect(bar.find('.status').exists()).toBe(false)
    await w.find('.page-size input').setValue('100')
    expect(bar.find('.status').text()).toBe(messages.unsaved)
    expect(saveButton(w).attributes('disabled')).toBeUndefined()
  })
})

describe('ComposePanel: addresses', () => {
  const rows = w => w.findAll('li.address')
  const dialog = w => w.find('.address-dialog')
  // Opens the edit dialog for row i (or the New address dialog for -1).
  async function open(w, i) {
    if (i < 0) await w.find('.add-identity').trigger('click')
    else await rows(w)[i].find('.edit').trigger('click')
    return dialog(w)
  }
  async function fill(d, { email, name, replyTo, signature, def } = {}) {
    if (email !== undefined) await d.find('.email input').setValue(email)
    if (name !== undefined) await d.find('.name input').setValue(name)
    if (replyTo !== undefined) await d.find('.reply-to input').setValue(replyTo)
    if (signature !== undefined) await d.find('.signature textarea').setValue(signature)
    if (def !== undefined) await d.find('.default input').setValue(def)
  }
  const done = w => w.find('.bm-dialog .done').trigger('click')

  it('offers the login address when the list is empty', async () => {
    const { w, stubs } = setup(ComposePanel)
    expect(w.find('.bm-empty-state').exists()).toBe(true)
    const add = w.findAll('button').find(b => b.text().includes('joe@example.com'))
    await add.trigger('click')
    expect(rows(w)).toHaveLength(1)
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('identities')).toEqual({
      addresses: [{ email: 'joe@example.com', name: '', signature: '', replyTo: '', default: true }]
    })
    expect(stubs.toasts.at(-1).kind).toBe('success')
  })

  it('shows one line per address: the address, arrows and trash, with the default marked', () => {
    const prefs = {
      identities: {
        addresses: [
          { email: 'a@example.com', name: 'Ann', signature: 'A sig', replyTo: 'r@example.com' },
          { email: '*@jo.example.com', name: 'Jo', default: true }
        ]
      }
    }
    const { w } = setup(ComposePanel, { prefs })
    const [a, b] = rows(w)
    expect(a.find('.email').text()).toBe('a@example.com')
    expect(a.text()).not.toContain('Ann')
    expect(a.text()).not.toContain('A sig')
    expect(a.findAll('input, textarea')).toHaveLength(0)
    expect(a.findAll('button').map(x => x.attributes('data-icon'))).toEqual(['rename', 'moveUp', 'moveDown', 'delete'])
    for (const btn of w.findAll('li.address button')) expect(btn.attributes('title')).toBeTruthy()
    // The address is plain text; the pencil opens the dialog.
    expect(a.find('.edit').attributes('title')).toBe('Edit a@example.com')
    expect(a.find('.open').attributes('role')).toBeUndefined()
    expect(a.find('.open').attributes('tabindex')).toBeUndefined()
    expect(a.classes()).not.toContain('default')
    expect(b.classes()).toContain('default')
    expect(b.find('.badge').text()).toBe(messages.identityDefault)
    expect(a.find('.badge').exists()).toBe(false)
    expect(a.find('.up').attributes('disabled')).toBeDefined()
    expect(b.find('.down').attributes('disabled')).toBeDefined()
    expect(a.find('.down').attributes('disabled')).toBeUndefined()
  })

  it('edits an address in the dialog; Save in the action bar stores it', async () => {
    const prefs = { identities: { addresses: [{ email: 'joe@example.com', name: 'Joe', signature: 'J', default: true }] } }
    const { w, stubs } = setup(ComposePanel, { prefs })
    const d = await open(w, 0)
    expect(w.find('.bm-dialog').attributes('data-title')).toBe(messages.editAddressTitle)
    expect(d.find('.email input').element.value).toBe('joe@example.com')
    expect(d.find('.name input').element.value).toBe('Joe')
    expect(d.find('.signature textarea').element.value).toBe('J')
    // The default stays until another address takes it.
    expect(d.find('.default input').element.checked).toBe(true)
    expect(d.find('.default input').attributes('disabled')).toBeDefined()
    await fill(d, { name: ' Jo Example ', signature: 'Jo\nhttps://jo.example.com', replyTo: 'r@example.com' })
    await done(w)
    expect(w.find('.bm-dialog').exists()).toBe(false)
    expect(stubs.$prefs.get('identities').addresses[0].name).toBe('Joe')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('identities')).toEqual({
      addresses: [{ email: 'joe@example.com', name: 'Jo Example', signature: 'Jo\nhttps://jo.example.com', replyTo: 'r@example.com', default: true }]
    })
  })

  it('Cancel leaves the address as it was', async () => {
    const prefs = { identities: { addresses: [{ email: 'joe@example.com', name: 'Joe', default: true }] } }
    const { w } = setup(ComposePanel, { prefs })
    const d = await open(w, 0)
    await fill(d, { name: 'Other' })
    await w.find('.bm-dialog .cancel').trigger('click')
    expect(w.find('.bm-dialog').exists()).toBe(false)
    expect(w.vm.form.addresses[0].name).toBe('Joe')
    expect(w.vm.dirty).toBe(false)
  })

  it('adds a new wildcard address with its own name and signature and makes it the default', async () => {
    const prefs = { identities: { addresses: [{ email: 'joe@example.com', name: 'Joe', signature: 'J', default: true }] } }
    const { w, stubs } = setup(ComposePanel, { prefs })
    const d = await open(w, -1)
    expect(w.find('.bm-dialog').attributes('data-title')).toBe(messages.newAddressTitle)
    expect(d.find('.email input').element.value).toBe('')
    expect(d.find('.default input').attributes('disabled')).toBeUndefined()
    await fill(d, { email: '*@jo.example.com', name: 'Jo Quotes', signature: 'Quotes desk', def: true })
    await done(w)
    expect(rows(w).map(r => r.find('.email').text())).toEqual(['joe@example.com', '*@jo.example.com'])
    expect(rows(w)[1].classes()).toContain('default')
    expect(rows(w)[0].classes()).not.toContain('default')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('identities')).toEqual({
      addresses: [
        { email: 'joe@example.com', name: 'Joe', signature: 'J', replyTo: '', default: false },
        { email: '*@jo.example.com', name: 'Jo Quotes', signature: 'Quotes desk', replyTo: '', default: true }
      ]
    })
    expect(stubs.$prefs.get('signature')).toEqual({ enabled: true, sigFirst: false })
  })

  it('the first new address is the default', async () => {
    const { w } = setup(ComposePanel)
    const d = await open(w, -1)
    expect(d.find('.default input').element.checked).toBe(true)
    expect(d.find('.default input').attributes('disabled')).toBeDefined()
    await fill(d, { email: 'a@example.com' })
    await done(w)
    expect(w.vm.form.addresses.map(a => [a.email, a.default])).toEqual([['a@example.com', true]])
  })

  it('checks the address in the dialog: bad, duplicate, bad Reply-To, too long', async () => {
    const prefs = { identities: { addresses: [{ email: 'joe@example.com', default: true }] } }
    const { w, stubs } = setup(ComposePanel, { prefs })
    const d = await open(w, -1)
    await done(w)
    expect(d.find('.email .error').exists()).toBe(true)
    await fill(d, { email: 'not an address' })
    await done(w)
    expect(d.find('.email .error').text()).toMatch(/email/)
    await fill(d, { email: 'JOE@example.com', replyTo: 'nope' })
    await done(w)
    expect(d.find('.email .error').text()).toBe(messages.identityDuplicate)
    expect(d.find('.reply-to .error').text()).toMatch(/email/)
    await fill(d, { email: 'b@example.com', replyTo: '', signature: 'x'.repeat(20001) })
    await done(w)
    expect(d.find('.signature .error').exists()).toBe(true)
    expect(w.vm.form.addresses).toHaveLength(1)
    await fill(d, { signature: 'ok' })
    await done(w)
    expect(w.vm.form.addresses).toHaveLength(2)
    // Editing an address does not count itself as a duplicate.
    const e = await open(w, 0)
    await fill(e, { name: 'Joe' })
    await done(w)
    expect(w.find('.bm-dialog').exists()).toBe(false)
    expect(stubs.calls).toHaveLength(0)
  })

  it('reads an old array-shaped section and saves the new shape', async () => {
    const { w, stubs } = setup(ComposePanel)
    // An old prefs file: one name and signature per address.
    const get = stubs.$prefs.get
    stubs.$prefs.get = section => section === 'identities'
      ? [
          { name: 'Old', email: 'a@example.com', signature: 'A sig' },
          { name: 'Main', email: '*@jo.example.com', replyTo: 'a@example.com', signature: 'Main sig', default: true }
        ]
      : get(section)
    w.vm.load()
    await w.vm.$nextTick()
    expect(rows(w).map(r => r.find('.email').text())).toEqual(['a@example.com', '*@jo.example.com'])
    let saved
    stubs.$prefs.set = async (section, value) => { if (section === 'identities') saved = value; return value }
    await w.find('.request-mdn input').setValue(true)
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(saved).toEqual({
      addresses: [
        { email: 'a@example.com', name: 'Old', signature: 'A sig', replyTo: '', default: false },
        { email: '*@jo.example.com', name: 'Main', signature: 'Main sig', replyTo: 'a@example.com', default: true }
      ]
    })
  })

  it('reads the shared name and signature shape and gives them to each address', () => {
    const prefs = { identities: { addresses: [{ email: 'a@example.com', default: true }, { email: 'b@example.com' }] } }
    const { w, stubs } = setup(ComposePanel, { prefs })
    const get = stubs.$prefs.get
    stubs.$prefs.get = section => section === 'identities'
      ? { name: 'Ann', signature: 'Sig', addresses: [{ email: 'a@example.com', default: true }, { email: 'b@example.com' }] }
      : get(section)
    w.vm.load()
    expect(w.vm.form.addresses.map(a => [a.name, a.signature])).toEqual([['Ann', 'Sig'], ['Ann', 'Sig']])
  })

  it('moves rows; the trash asks first and keeps one default', async () => {
    const prefs = { identities: { addresses: [{ email: 'a@example.com', default: true }, { email: 'b@example.com' }] } }
    const { w, stubs } = setup(ComposePanel, { prefs })
    const emails = () => w.vm.form.addresses.map(x => x.email)
    await rows(w)[1].find('.up').trigger('click')
    expect(emails()).toEqual(['b@example.com', 'a@example.com'])
    expect(rows(w)[1].classes()).toContain('default')
    await rows(w)[1].find('.remove').trigger('click')
    expect(w.find('.bm-dialog').attributes('data-title')).toBe(messages.removeTitle)
    expect(w.find('.remove-text').text()).toContain('a@example.com')
    await w.find('.bm-dialog .keep').trigger('click')
    expect(emails()).toEqual(['b@example.com', 'a@example.com'])
    await rows(w)[1].find('.remove').trigger('click')
    await w.find('.bm-dialog .confirm-remove').trigger('click')
    expect(emails()).toEqual(['b@example.com'])
    expect(w.vm.form.addresses[0].default).toBe(true)
    // The last address stays.
    expect(rows(w)[0].find('.remove').attributes('disabled')).toBeDefined()
    expect(rows(w)[0].find('.remove').attributes('title')).toBe(messages.keepOne)
    await resetButton(w).trigger('click')
    expect(emails()).toEqual(['a@example.com', 'b@example.com'])
    expect(stubs.calls).toHaveLength(0)
  })

  it('clicking the address itself opens nothing', async () => {
    const prefs = { identities: { addresses: [{ email: 'a@example.com', default: true }] } }
    const { w } = setup(ComposePanel, { prefs })
    await rows(w)[0].find('.open').trigger('click')
    expect(dialog(w).exists()).toBe(false)
  })

  it('marks a row whose stored address is bad and shows it in the dialog', async () => {
    const prefs = { identities: { addresses: [{ email: 'joe@example.com', default: true }] } }
    const { w, stubs } = setup(ComposePanel, { prefs })
    w.vm.form.addresses.push({ key: 999, email: 'JOE@example.com', name: '', signature: '', replyTo: 'nope', default: false })
    await w.vm.$nextTick()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.vm.errors['identities.addresses[1].email']).toBe(messages.identityDuplicate)
    expect(w.vm.errors['identities.addresses[1].replyTo']).toMatch(/email/)
    expect(rows(w)[1].classes()).toContain('invalid')
    expect(rows(w)[1].find('.row-error').text()).toBe(messages.identityDuplicate)
    expect(stubs.$prefs.get('identities').addresses).toHaveLength(1)
    expect(stubs.toasts.at(-1).kind).toBe('error')
    const d = await open(w, 1)
    expect(d.find('.reply-to .error').text()).toMatch(/email/)
  })

  it('shows a server field error on its row in our own words', async () => {
    const prefs = { identities: { addresses: [{ email: 'joe@example.com', default: true }] } }
    const { w, stubs } = setup(ComposePanel, { prefs })
    stubs.$prefs.set = async () => { throw apiError('BAD_REQUEST', 'Not yours.', 'addresses[0].email') }
    await w.find('.request-mdn input').setValue(true)
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.vm.errors['identities.addresses[0].email']).toBe(messages['invalid.email'])
    expect(rows(w)[0].find('.row-error').text()).toBe(messages['invalid.email'])
    expect(stubs.toasts.at(-1).message).toContain(messages['invalid.email'])
  })

  it('shows a row error with its field name', async () => {
    const prefs = { identities: { addresses: [{ email: 'joe@example.com', default: true }] } }
    const { w } = setup(ComposePanel, { prefs })
    w.vm.form.addresses[0].name = 'x'.repeat(201)
    await w.vm.$nextTick()
    await saveButton(w).trigger('click')
    await flushPromises()
    const message = messages.tooLong.replace('{max}', '200')
    expect(w.vm.errors['identities.addresses[0].name']).toBe(message)
    expect(rows(w)[0].find('.row-error').text()).toBe(`${messages['field.name']}: ${message}`)
  })

  it('shows the API error text for a failed save', async () => {
    const { w, stubs } = setup(ComposePanel)
    stubs.$t.add('core', { 'error.MAIL_SERVER': 'Server down.' })
    stubs.$prefs.set = async () => { throw apiError('MAIL_SERVER', 'imap said no') }
    await w.find('.request-mdn input').setValue(true)
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(stubs.toasts.at(-1).message).toBe(messages.saveFailed.replace('{message}', 'Server down.'))
  })

  it('turns the automatic signature off', async () => {
    const { w, stubs } = setup(ComposePanel)
    expect(w.find('.sig-enabled input').element.checked).toBe(true)
    await w.find('.sig-enabled input').setValue(false)
    expect(w.find('.prefix-sig').exists()).toBe(false)
    expect(w.find('.sig-first input').attributes('disabled')).toBeDefined()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('signature')).toEqual({ enabled: false, sigFirst: false })
  })
})

describe('GeneralPanel', () => {
  it('saves the time zone, date and hour format and keeps the theme and page size', async () => {
    const { w, stubs } = setup(GeneralPanel, { prefs: { display: { theme: 'dompie', pageSize: 200 } } })
    await w.find('.hour-format select').setValue('24')
    await w.find('.date-format select').setValue('ymd')
    await w.find('.timezone select').setValue('Europe/Amsterdam')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('display')).toEqual({
      ...displayDefaults(), pageSize: 200, hour24: true, dateFormat: 'ymd', timezone: 'Europe/Amsterdam', theme: 'dompie'
    })
    expect(w.find('.page-size').exists()).toBe(false)
    expect(w.find('.column-list').exists()).toBe(false)
  })

  it('saves the language at once and switches $t', async () => {
    const { w, stubs } = setup(GeneralPanel, { prefs: { display: { theme: 'dompie' } } })
    stubs.$t.add('options', { language: 'Sprache' }, 'de')
    const sel = w.find('.language select')
    expect(sel.findAll('option').map(o => o.text())).toEqual(['English', 'Deutsch', 'Italiano', 'ქართული', 'Suomi', '简体中文'])
    await sel.setValue('de')
    await flushPromises()
    expect(stubs.$prefs.get('display')).toEqual({ ...displayDefaults(), theme: 'dompie', language: 'de' })
    expect(stubs.$t.locale).toBe('de')
    expect(w.find('.language .label').text()).toBe('Sprache')
    // The Save bar has nothing to save.
    expect(saveButton(w).attributes('disabled')).toBeDefined()
  })

  it('lists the saved time zone even when the browser does not know it', () => {
    const { w } = setup(GeneralPanel, { prefs: { display: { timezone: 'Mars/Olympus' } } })
    expect(w.vm.timezones.map(o => o.value)).toContain('Mars/Olympus')
    expect(w.vm.timezones[0].value).toBe('UTC')
  })

  it('shows the sections other layers add for General', () => {
    const Extra = defineComponent({ name: 'Extra', render: () => h('p', { class: 'extra-section' }) })
    const { w } = setup(GeneralPanel, {}, s => s.$registry.registerOptionsSection({ id: 'x', layer: 'notify', panel: 'general', component: Extra, order: 1 }))
    expect(w.find('.extra-section').exists()).toBe(true)
  })
})

describe('DisplayPanel (Messages)', () => {
  it('saves the page size and keeps the other display fields', async () => {
    const { w, stubs } = setup(DisplayPanel, { prefs: { display: { theme: 'dompie', timezone: 'Europe/Amsterdam' } } })
    expect(w.find('.language').exists()).toBe(false)
    expect(w.find('.timezone').exists()).toBe(false)
    await w.find('.page-size input').setValue('200')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('display')).toEqual({ ...displayDefaults(), pageSize: 200, timezone: 'Europe/Amsterdam', theme: 'dompie' })
  })

  it('rejects a page size out of range', async () => {
    const { w, stubs } = setup(DisplayPanel)
    await w.find('.page-size input').setValue('5000')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.find('.page-size .error').text()).toBe(messages.pageSizeError)
    expect(stubs.$prefs.get('display').pageSize).toBe(50)
  })
})

describe('DisplayPanel (Messages): list columns', () => {
  it('shows saved columns first, then the rest, and saves a new order', async () => {
    const { w, stubs } = setup(DisplayPanel, { prefs: { list: { columns: ['date', 'from', 'subject'], threadFolders: ['INBOX'] } } })
    expect(w.find('h3').text()).toBe(messages.columnsTitle)
    expect(w.findAll('li').map(li => li.attributes('data-column'))).toEqual(['date', 'from', 'subject', 'flags', 'to', 'size', 'priority'])
    await w.findAll('li')[1].find('.up').trigger('click')
    await w.find('li[data-column="size"] input').setValue(true)
    await w.find('li[data-column="date"] input').setValue(false)
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('list')).toEqual({
      columns: ['from', 'subject', 'size'], sort: listDefaults().sort, threadFolders: ['INBOX']
    })
  })

  it('needs at least one column', async () => {
    const { w, stubs } = setup(DisplayPanel, { prefs: { list: { columns: ['subject'] } } })
    await w.find('li[data-column="subject"] input').setValue(false)
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.find('.error').text()).toBe(messages.columnNeedOne)
    expect(stubs.$prefs.get('list').columns).toEqual(['subject'])
  })
})

describe('ComposePanel: compose settings', () => {
  it('shows the addresses, then the signature and compose settings', () => {
    const { w } = setup(ComposePanel, { prefs: { identities: { addresses: [{ email: 'a@example.com', default: true }] } } })
    const order = ['li.address', '.add-identity', '.sig-enabled', '.sig-first', '.citation', '.request-mdn']
    const els = order.map(sel => w.find(sel).element)
    for (let i = 1; i < els.length; i++) {
      expect(els[i - 1].compareDocumentPosition(els[i]) & Node.DOCUMENT_POSITION_FOLLOWING, order[i]).toBeTruthy()
    }
    expect(w.findAll('.thread-list')).toHaveLength(0)
    // No shared name or signature fields any more.
    expect(w.find('.options-compose > .name').exists()).toBe(false)
  })

  it('saves the compose options with the addresses in one save', async () => {
    const { w, stubs } = setup(ComposePanel, { prefs: { identities: { addresses: [{ email: 'a@example.com', default: true }] } } })
    await w.find('li.address .edit').trigger('click')
    await w.find('.address-dialog .name input').setValue('Ann')
    await w.find('.bm-dialog .done').trigger('click')
    expect(w.findAll('.citation option')).toHaveLength(4)
    expect(w.findAll('.citation option').map(o => o.text())).toEqual([
      'No quote line', 'Ann said:', '<quote who="Ann">', 'On Sun, Nov 15 2026 15:45, Ann wrote:'
    ])
    await w.find('.citation select').setValue('author_said')
    await w.find('.self-reply-all input').setValue(true)
    await w.find('.request-mdn input').setValue(true)
    expect(w.find('.delete-move-next').exists()).toBe(false)
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(stubs.$prefs.get('compose')).toEqual({
      citationStyle: 'author_said', includeSelfReplyAll: true, requestMdn: true
    })
    expect(stubs.$prefs.get('identities').addresses[0].name).toBe('Ann')
  })
})

describe('prefs not loaded yet', () => {
  it('shows a spinner, then the form when prefs arrive', async () => {
    const { w, stubs } = setup(ComposePanel)
    stubs.$prefs.loaded = false
    w.vm.form = null
    await w.vm.$nextTick()
    expect(w.find('.bm-spinner').exists()).toBe(true)
    stubs.$prefs.loaded = true
    await w.vm.$nextTick()
    await w.vm.$nextTick()
    expect(w.find('.citation').exists()).toBe(true)
  })
})
