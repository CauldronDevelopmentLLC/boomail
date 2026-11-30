// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, h } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import { WIDGETS, ACTION_ICONS } from '#shared/kit-api.js'
import { expand, migrate } from '#shared/prefs/identities.js'
import FromField from '../../components/from/Field.vue'
import EditorHeaders from '../../components/editor/Headers.vue'
import EditorOptions from '../../components/editor/Options.vue'
import EditorBody from '../../components/editor/Body.vue'
import ComposePage from '../../pages/compose.vue'
import composePlugin, { registerCompose, inSent } from '../../plugins/compose.js'
import { buildComposeMessage } from '../../utils/reply-from-quote.js'

// Kit stubs built from shared/kit-api.js, so a prop the kit does not have fails here.
function kitStub(name) {
  const def = WIDGETS[name]
  return {
    name,
    props: Object.keys(def.props),
    emits: Object.keys(def.emits),
    setup(props, { emit, slots, expose }) {
      expose({ focus() {}, setSelection() {} })
      return () => h('div', { class: `stub-${name}`, 'data-props': JSON.stringify(props) }, [
        name === 'BmInput' || name === 'BmTextarea'
          ? h('textarea', { value: props.modelValue, onInput: e => emit('update:modelValue', e.target.value) })
          : null,
        slots.default?.(), slots.actions?.()
      ])
    }
  }
}
const kit = Object.fromEntries(Object.keys(WIDGETS).map(n => [n, kitStub(n)]))
// Nuxt defines defineNuxtPlugin; tests run without Nuxt.
vi.hoisted(() => { globalThis.defineNuxtPlugin ??= def => def })

const W2 = {
  AttachmentsPanel: { inject: ['compose'], render() { return h('div', { class: 'w2-attachments' }, String(this.compose.attachments.length)) } },
  SendBar: { render() { return h('div', { class: 'w2-send' }, [this.$slots.default?.(), this.$slots.end?.()]) } }
}
// The Add signature button in the send bar row.
const addSignature = w => w.findAllComponents({ name: 'BmButton' }).find(b => props(b).icon === 'addSignature')
const globalComponents = { FromField, EditorHeaders, EditorOptions, EditorBody }
const props = w => JSON.parse(w.attributes('data-props'))

// Each address has its own name and signature.
const identities = [
  { name: 'Jo Example', email: 'jo@labs.example', replyTo: '', signature: 'Jo\nExample', default: true },
  { name: 'Joe', email: 'joe@example.com', replyTo: '', signature: 'Joe', default: false },
  { name: 'Jo Sales', email: '*@jo.example.com', replyTo: '', signature: 'JC', default: false }
]

const original = {
  from: [{ name: 'Maria Rossi', address: 'maria@example.it' }], to: [{ name: '', address: 'quotes@jo.example.com' }],
  cc: [], replyTo: [], xOriginalTo: [], deliveredTo: [], subject: 'Quote', date: new Date('2026-11-15T18:42:00Z'),
  messageId: '<m1@x>', inReplyTo: null, references: [], text: 'Hi Jo', attachments: []
}

function initResponse(mode, ids = identities, signaturePrefs = {}, to = '', subject = '', body = '') {
  const b = buildComposeMessage({ mode, original: mode === 'new' ? null : original, identities: ids, signaturePrefs, to, subject, body, user: 'jo@example.com', source: { folder: 'INBOX', uid: 3 } })
  return { draftId: 'd1', identities: ids, identity: b.identity, message: b.message, attachments: [], signature: b.signature, maxBytes: 40960000 }
}

function mountPage({ mode = 'reply', ids = identities, init, signature = {}, query } = {}) {
  const stubs = createPluginStubs({
    reactive,
    // Prefs hold the new section shape; the compose API sends one object per address.
    prefs: { identities: migrate(ids), signature },
    api: { 'compose.init': init || (q => initResponse(q.mode, ids, signature, q.to, q.subject, q.body)) }
  })
  registerCompose(stubs)
  const $route = { path: '/compose', query: query || (mode === 'new' ? {} : { mode, folder: 'INBOX', uid: '3' }) }
  const w = mount(ComposePage, {
    global: { mocks: { ...stubs.globals, $route }, stubs: { ...kit, ...W2 }, components: globalComponents }
  })
  return { w, stubs }
}

describe('compose plugin', () => {
  it('adds the Compose nav item and the text, W2 keys included', () => {
    const stubs = createPluginStubs({ reactive })
    registerCompose(stubs)
    expect(composePlugin).toMatchObject({ name: 'compose:setup', dependsOn: ['core:registry', 'core:i18n'] })
    expect(stubs.$registry.nav).toEqual([{ id: 'compose', layer: 'compose', label: 'compose.nav', icon: 'compose', to: '/compose', order: 10 }])
    expect(stubs.$t('compose.nav')).toBe('Compose')
    for (const k of ['drop', 'noRoom', 'tooLarge', 'uploadFailed', 'send', 'saveDraft', 'discard', 'discardTitle', 'discardText', 'keep', 'sizeLeft',
      'sizeOver', 'uploading.one', 'uploading.other', 'saving', 'saveFailed', 'saved', 'sendError.sender', 'sendError.recipient',
      'sendError.tooLarge', 'sendFailed', 'sentToast', 'savedToast', 'discardedToast']) {
      expect(stubs.$t(`compose.${k}`), k).not.toBe(`compose.${k}`)
    }
    expect(stubs.$t('compose.sizeLeft', { size: '1 MB', max: '40 MB', left: '39 MB' })).toBe('Size 1 MB of 40 MB. 39 MB left')
  })

  it('adds Reply, Reply all, Forward, Forward as attachment and Edit as new to the reader toolbar', async () => {
    const stubs = createPluginStubs({ reactive })
    registerCompose(stubs)
    const list = stubs.$registry.messageActions
    expect(list.map(a => [a.id, a.icon, stubs.$t(a.label)])).toEqual([
      ['reply', 'reply', 'Reply'], ['reply-all', 'replyAll', 'Reply all'],
      ['forward', 'forward', 'Forward'], ['forward-attachment', 'forwardAttachment', 'Forward as attachment'],
      ['edit-as-new', 'editAsNew', 'Edit as new']
    ])
    for (const a of list) expect(ACTION_ICONS[a.icon], a.icon).toBeTruthy()
    expect(ACTION_ICONS.editAsNew).toBe('pencil')
    const pushed = []
    const folders = [
      { path: 'INBOX', parent: null, role: 'inbox' },
      { path: 'INBOX.Sent', parent: 'INBOX', role: 'sent' },
      { path: 'INBOX.Sent.2025', parent: 'INBOX.Sent', role: null }
    ]
    const ctx = { folder: 'INBOX.Sent.2025', uid: 42, folders, message: null, $api: stubs.$api, $router: { push: p => pushed.push(p) } }
    for (const a of list) {
      expect(a.visible(ctx)).toBe(true)
      await a.run(ctx)
    }
    const q = 'folder=INBOX.Sent.2025&uid=42'
    expect(pushed).toEqual([
      `/compose?mode=reply&${q}`, `/compose?mode=reply-all&${q}`, `/compose?mode=forward&${q}`,
      `/compose?mode=forward-attachment&${q}`, `/compose?mode=edit-as-new&${q}`
    ])
    expect(list[0].visible({ folder: 'INBOX', uid: null })).toBe(false)
  })

  it('shows Edit as new only in Sent and its subfolders', () => {
    const folders = [
      { path: 'INBOX', parent: null, role: 'inbox' },
      { path: 'INBOX.Sent', parent: 'INBOX', role: 'sent' },
      { path: 'INBOX.Sent.2025', parent: 'INBOX.Sent', role: null },
      { path: 'INBOX.Sent stuff', parent: 'INBOX', role: null },
      { path: 'INBOX.Drafts', parent: 'INBOX', role: 'drafts' }
    ]
    expect(inSent(folders, 'INBOX.Sent')).toBe(true)
    expect(inSent(folders, 'INBOX.Sent.2025')).toBe(true)
    for (const path of ['INBOX', 'INBOX.Sent stuff', 'INBOX.Drafts', 'Missing']) expect(inSent(folders, path), path).toBe(false)
    expect(inSent(undefined, 'INBOX.Sent')).toBe(false)
    const stubs = createPluginStubs({ reactive })
    registerCompose(stubs)
    const edit = stubs.$registry.messageActions.find(a => a.id === 'edit-as-new')
    expect(edit.visible({ folder: 'INBOX', uid: 1, folders })).toBe(false)
    expect(edit.visible({ folder: 'INBOX.Sent', uid: 1, folders })).toBe(true)
  })
})

describe('FromField', () => {
  it('lists every entry with no hint text and passes picks up', async () => {
    const stubs = createPluginStubs({ reactive })
    registerCompose(stubs)
    const w = mount(FromField, {
      props: { identities, modelValue: 'quotes@jo.example.com', index: 2 },
      global: { mocks: stubs.globals, stubs: kit }
    })
    const combo = w.findComponent({ name: 'BmCombobox' })
    const p = props(combo)
    expect(p.modelValue).toBe('quotes@jo.example.com')
    expect(p.entries.map(e => e.value)).toEqual(['jo@labs.example', 'joe@example.com', '*@jo.example.com'])
    expect(p.entries.map(e => e.label)).toEqual(['Jo Example <jo@labs.example>', 'Joe <joe@example.com>', 'Jo Sales <…@jo.example.com>'])
    // No "default" marker and no "type the name before the @" note.
    for (const e of p.entries) expect(Object.keys(e)).toEqual(['value', 'label'])
    combo.vm.$emit('select', 1)
    combo.vm.$emit('update:modelValue', 'joe@example.com')
    expect(w.emitted('update:index')).toEqual([[1]])
    expect(w.emitted('update:modelValue')).toEqual([['joe@example.com']])
  })
})

describe('EditorOptions', () => {
  it('offers the three priorities', async () => {
    const stubs = createPluginStubs({ reactive })
    const w = mount(EditorOptions, { props: { priority: 'high' }, global: { mocks: stubs.globals, stubs: kit } })
    const menu = w.findComponent({ name: 'BmMenuButton' })
    expect(props(menu).items.map(i => [i.id, i.checked])).toEqual([['high', true], ['normal', false], ['low', false]])
    expect(props(menu).icon).toBe('priorityHigh')
    menu.vm.$emit('select', 'low')
    expect(w.emitted('update:priority')).toEqual([['low']])
  })
})

describe('compose page', () => {
  it('loads a reply with the matched From and the signature', async () => {
    const { w, stubs } = mountPage()
    await flushPromises()
    expect(stubs.calls[0]).toMatchObject({ id: 'compose.init', args: [{ mode: 'reply', folder: 'INBOX', uid: 3 }] })
    expect(w.find('h1').text()).toBe('Reply')
    const from = props(w.findComponent({ name: 'BmCombobox' }))
    expect(from.modelValue).toBe('quotes@jo.example.com')
    const body = w.findComponent({ name: 'BmTextarea' })
    expect(props(body).modelValue.endsWith('\n\nJC')).toBe(true)
    expect(w.find('.w2-attachments').exists()).toBe(true)
  })

  it('lays out header fields, then the send bar, the message and the attachments', async () => {
    const { w } = mountPage()
    await flushPromises()
    const order = [...w.find('.compose-form').element.children].map(e => e.className.split(' ')[0])
    expect(order).toEqual(['compose-fields', 'w2-send', 'editor-body', 'w2-attachments'])
    // The size budget sits with the attachments, not in the send bar.
    expect(w.find('.w2-send').attributes('show-size')).toBe('false')
    // The message box starts at 14 rows and does not grow to fill the screen.
    const ta = props(w.findComponent({ name: 'BmTextarea' }))
    expect(ta.rows).toBe(14)
    expect(ta.autosize).toBeUndefined()
    // Kit labels beside compact fields, one label width for the whole header.
    const fields = [w.findComponent({ name: 'BmCombobox' }), ...w.findAllComponents({ name: 'BmInput' })]
    expect(fields.map(f => props(f).label)).toEqual(['From', 'To', 'Cc', 'Bcc', 'Subject'])
    for (const f of fields) expect(props(f)).toMatchObject({ size: 'sm', labelPosition: 'side' })
    expect(w.find('.compose-fields').attributes('style')).toContain('--bm-label-width: 8ch')
    expect(w.find('.field-label').exists()).toBe(false)
  })

  it('swaps the signature when From changes and keeps typed text', async () => {
    const { w } = mountPage()
    await flushPromises()
    const ta = w.findComponent({ name: 'BmTextarea' }).find('textarea')
    await ta.setValue('Thanks Maria.' + ta.element.value)
    w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
    await flushPromises()
    const body = props(w.findComponent({ name: 'BmTextarea' })).modelValue
    expect(body.startsWith('Thanks Maria.\n\nOn ')).toBe(true)
    expect(body.endsWith('\n\nJoe')).toBe(true)
    expect(w.vm.state.message.from).toBe('joe@example.com')
  })

  it('leaves an edited signature and says so', async () => {
    const { w } = mountPage()
    await flushPromises()
    const ta = w.findComponent({ name: 'BmTextarea' }).find('textarea')
    await ta.setValue(ta.element.value + ' (mobile)')
    w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 0)
    await flushPromises()
    expect(props(w.findComponent({ name: 'BmTextarea' })).modelValue.endsWith('JC (mobile)')).toBe(true)
    expect(w.findComponent({ name: 'EditorBody' }).props('notice')).toMatch(/^Signature not updated/)
  })

  it('empties From on a wildcard until the name part is typed', async () => {
    const { w } = mountPage({ mode: 'new' })
    await flushPromises()
    const combo = w.findComponent({ name: 'BmCombobox' })
    combo.vm.$emit('select', 2)
    await flushPromises()
    expect(w.vm.state.message.from).toBe('')
    expect(w.vm.state.fromComplete).toBe(false)
    // No error while the user has not typed the name part yet.
    w.vm.state.dirty = true
    await flushPromises()
    expect(props(w.findComponent({ name: 'BmCombobox' })).error).toBe('')
    combo.vm.$emit('update:modelValue', 'sales@jo.example.com')
    await flushPromises()
    expect(w.vm.state.message.from).toBe('sales@jo.example.com')
    expect(w.vm.state.fromComplete).toBe(true)
    expect(props(w.findComponent({ name: 'BmTextarea' })).modelValue).toBe('\n\nJC')
  })

  it('keeps priority and read receipt in the shared state and always shows Bcc', async () => {
    const { w } = mountPage({ mode: 'new' })
    await flushPromises()
    // Priority and the receipt sit on the send bar's row (its end slot).
    expect(w.find('.w2-send .editor-options').exists()).toBe(true)
    w.findComponent({ name: 'BmMenuButton' }).vm.$emit('select', 'high')
    const boxes = w.findAllComponents({ name: 'BmCheckbox' })
    expect(boxes.map(b => props(b).label)).toEqual(['Request read receipt'])
    boxes[0].vm.$emit('update:modelValue', true)
    await flushPromises()
    expect(w.vm.state.message.priority).toBe('high')
    expect(w.vm.state.message.requestMdn).toBe(true)
    expect(w.findAllComponents({ name: 'BmInput' }).map(i => props(i).label)).toEqual(['To', 'Cc', 'Bcc', 'Subject'])
  })

  it('keeps the body as it is on From change when every address shares the signature', async () => {
    const shared = expand({ name: 'Jo Example', signature: 'Jo\nExample Labs', addresses: [{ email: 'jo@labs.example', default: true }, { email: 'jo@example.com' }] })
    const { w } = mountPage({ mode: 'new', ids: shared })
    await flushPromises()
    const before = w.vm.state.message.body
    expect(before).toBe('\n\nJo\nExample Labs')
    w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
    await flushPromises()
    expect(w.vm.state.message.from).toBe('jo@example.com')
    expect(w.vm.state.message.body).toBe(before)
    expect(w.findComponent({ name: 'EditorBody' }).props('notice')).toBe('')
  })

  it('inserts no signature and none on From change when signatures are off', async () => {
    const { w } = mountPage({ signature: { enabled: false } })
    await flushPromises()
    const ta = w.findComponent({ name: 'BmTextarea' })
    const before = props(ta).modelValue
    expect(before).not.toContain('JC')
    w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
    await flushPromises()
    expect(props(w.findComponent({ name: 'BmTextarea' })).modelValue).toBe(before)
    expect(w.vm.state.message.from).toBe('joe@example.com')
    expect(w.findComponent({ name: 'EditorBody' }).props('notice')).toBe('')
  })

  it('prefills subject and body from the URL for a new message', async () => {
    const { w, stubs } = mountPage({ query: { mode: 'new', to: 'list@example.org', subject: 'subscribe', body: 'Please add me.' } })
    await flushPromises()
    expect(stubs.calls[0].args[0]).toEqual({ mode: 'new', to: 'list@example.org', subject: 'subscribe', body: 'Please add me.' })
    expect(w.vm.state.message.subject).toBe('subscribe')
    expect(w.vm.state.message.to).toBe('list@example.org')
    expect(w.vm.state.message.body).toBe('Please add me.\n\nJo\nExample')
    // The signature is still tracked after the prefilled text.
    w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
    await flushPromises()
    expect(w.vm.state.message.body).toBe('Please add me.\n\nJoe')
  })

  it('has an Add signature button in the send bar, always enabled, with a tooltip', async () => {
    const { w } = mountPage({ mode: 'new' })
    await flushPromises()
    const btn = addSignature(w)
    expect(btn.element.closest('.w2-send')).not.toBeNull()
    expect(props(btn)).toMatchObject({ label: 'Add signature' })
    expect(props(btn).disabled).toBeFalsy()
    expect(props(btn).title).toMatch(/signature/)
  })

  it('Add signature replaces the signature boomail put in, or adds it again after the user removed it', async () => {
    const { w } = mountPage()
    await flushPromises()
    const ta = w.findComponent({ name: 'BmTextarea' }).find('textarea')
    await ta.setValue('Thanks.' + ta.element.value)
    const before = w.vm.state.message.body
    expect(before.endsWith('\n\nJC')).toBe(true)
    addSignature(w).vm.$emit('click')
    await flushPromises()
    // Same address: one signature, not two.
    expect(w.vm.state.message.body).toBe(before)
    // The user deletes the signature, then adds it back.
    await ta.setValue(before.slice(0, -'\n\nJC'.length))
    addSignature(w).vm.$emit('click')
    await flushPromises()
    expect(w.vm.state.message.body).toBe(before)
    // And a From change still swaps it.
    w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
    await flushPromises()
    expect(w.vm.state.message.body.endsWith('\n\nJoe')).toBe(true)
    expect(w.vm.state.message.body.match(/JC/g)).toBeNull()
  })

  it('Add signature puts the signature above the quote with sigFirst', async () => {
    const { w } = mountPage({ signature: { sigFirst: true } })
    await flushPromises()
    const body = w.vm.state.message.body
    expect(body.startsWith('\n\nJC\n\nOn ')).toBe(true)
    const ta = w.findComponent({ name: 'BmTextarea' }).find('textarea')
    await ta.setValue('Hi.' + body.slice('\n\nJC'.length))
    addSignature(w).vm.$emit('click')
    await flushPromises()
    expect(w.vm.state.message.body.startsWith('Hi.\n\nJC\n\nOn ')).toBe(true)
  })

  it('Add signature keeps a signature the user changed and adds the new one below it', async () => {
    const { w } = mountPage()
    await flushPromises()
    const ta = w.findComponent({ name: 'BmTextarea' }).find('textarea')
    await ta.setValue(ta.element.value + ' (mobile)')
    addSignature(w).vm.$emit('click')
    await flushPromises()
    expect(w.vm.state.message.body.endsWith('\n\nJC (mobile)\n\nJC')).toBe(true)
  })

  it('Add signature with signatures off or in a reopened draft; then From changes swap it', async () => {
    for (const opts of [{ signature: { enabled: false } }, { mode: 'draft' }]) {
      const init = opts.mode === 'draft'
        ? () => ({ ...initResponse('new'), message: { ...initResponse('new').message, body: 'Draft text', from: 'jo@labs.example' }, signature: null })
        : undefined
      const { w } = mountPage({ ...opts, init })
      await flushPromises()
      const before = w.vm.state.message.body
      expect(before).not.toMatch(/\n\nJo\nExample$|\n\nJC$/)
      // No swap on From change before the user adds one.
      const start = w.vm.state.identity
      const other = start === 1 ? 0 : 1
      w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', other)
      await flushPromises()
      expect(w.vm.state.message.body).toBe(before)
      addSignature(w).vm.$emit('click')
      await flushPromises()
      const sig = identities[other].signature
      expect(w.vm.state.message.body.endsWith('\n\n' + sig)).toBe(true)
      w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 2)
      await flushPromises()
      expect(w.vm.state.message.body.endsWith('\n\nJC')).toBe(true)
      expect(w.vm.state.message.body.includes(sig + '\n')).toBe(false)
    }
  })

  it('Add signature says so when the address has none and changes nothing', async () => {
    const ids = [{ name: 'Jo', email: 'jo@labs.example', replyTo: '', signature: '', default: true }]
    const { w, stubs } = mountPage({ mode: 'new', ids })
    await flushPromises()
    const before = w.vm.state.message.body
    addSignature(w).vm.$emit('click')
    await flushPromises()
    expect(w.vm.state.message.body).toBe(before)
    expect(stubs.toasts.at(-1)).toMatchObject({ message: 'This address has no signature.', kind: 'info' })
    expect(props(addSignature(w)).disabled).toBeFalsy()
  })

  it('shows a load error with a retry button', async () => {
    let n = 0
    const { w } = mountPage({ init: q => { if (!n++) throw apiError('NOT_FOUND', 'Message not found.'); return initResponse(q.mode) } })
    await flushPromises()
    expect(props(w.findComponent({ name: 'BmEmptyState' })).text).toBe('Message not found.')
    w.findComponent({ name: 'BmButton' }).vm.$emit('click')
    await flushPromises()
    expect(w.findComponent({ name: 'BmEmptyState' }).exists()).toBe(false)
    expect(w.findComponent({ name: 'BmCombobox' }).exists()).toBe(true)
  })
})
