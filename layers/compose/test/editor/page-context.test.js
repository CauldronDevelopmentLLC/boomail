// @vitest-environment happy-dom
// Compose and the AI pane's page context (shared/page-context.js): compose
// publishes its draft fields and serves insert(text) and replace(fields).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, h } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
import { WIDGETS } from '#shared/kit-api.js'
import { migrate } from '#shared/prefs/identities.js'
import { draftFields, replaceFields } from '#shared/page-context.js'
import * as s from '#shared/schema.js'
import FromField from '../../components/from/Field.vue'
import EditorHeaders from '../../components/editor/Headers.vue'
import EditorOptions from '../../components/editor/Options.vue'
import EditorBody from '../../components/editor/Body.vue'
import ComposePage from '../../pages/compose.vue'
import SendBar from '../../components/send/SendBar.vue'
import { registerCompose } from '../../plugins/compose.js'
import { buildComposeMessage } from '../../utils/reply-from-quote.js'
import { PUBLISH_MS, toPageDraft, insertAt, identityFor } from '../../utils/page-draft.js'

vi.hoisted(() => { globalThis.defineNuxtPlugin ??= def => def })

// Kit stubs from shared/kit-api.js. The textarea keeps a selection that a
// test can set, and exposes getSelection like BmTextarea.
function kitStub(name) {
  const def = WIDGETS[name]
  return {
    name,
    props: Object.keys(def.props),
    emits: Object.keys(def.emits),
    data: () => ({ sel: { start: 0, end: 0 } }),
    methods: {
      focus() {},
      setSelection(start, end = start) { this.sel = { start, end } },
      getSelection() { return { ...this.sel } }
    },
    render() {
      return h('div', { class: `stub-${name}` }, [
        name === 'BmInput' || name === 'BmTextarea'
          ? h('textarea', { value: this.modelValue, onInput: e => this.$emit('update:modelValue', e.target.value) })
          : null,
        this.$slots.default?.(), this.$slots.actions?.()
      ])
    }
  }
}
const kit = Object.fromEntries(Object.keys(WIDGETS).map(n => [n, kitStub(n)]))
const W2 = {
  AttachmentsPanel: { render: () => h('div') },
  SendBar: { render() { return h('div', [this.$slots.default?.(), this.$slots.end?.()]) } }
}
const components = { FromField, EditorHeaders, EditorOptions, EditorBody }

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

function initResponse(mode, signaturePrefs = {}, folder = 'INBOX') {
  const b = buildComposeMessage({ mode, original: mode === 'new' ? null : original, identities, signaturePrefs, user: 'jo@example.com', source: { folder, uid: 3 } })
  return { draftId: 'd1', identities, identity: b.identity, message: b.message, attachments: [], signature: b.signature, maxBytes: 40960000 }
}

const mounted = []
afterEach(() => { while (mounted.length) mounted.pop().unmount() })

async function mountPage({ mode = 'new', pageContext = true, signature = {}, folder = 'INBOX', init, api = {}, sendBar = false, $router, wait = true } = {}) {
  const stubs = createPluginStubs({
    reactive,
    prefs: { identities: migrate(identities), signature },
    api: { 'compose.init': init || (q => initResponse(q.mode, signature, q.folder)), ...api }
  })
  registerCompose(stubs)
  const globals = { ...stubs.globals }
  if (!pageContext) delete globals.$pageContext
  if ($router) globals.$router = $router
  const $route = { path: '/compose', query: mode === 'new' ? {} : { mode, folder, uid: '3' } }
  const fakes = sendBar ? { ...kit, AttachmentsPanel: W2.AttachmentsPanel } : { ...kit, ...W2 }
  const w = mount(ComposePage, {
    attachTo: document.body,
    global: { mocks: { ...globals, $route }, stubs: fakes, components: sendBar ? { ...components, SendBar } : components }
  })
  mounted.push(w)
  if (wait) await flushPromises()
  return { w, stubs, pc: stubs.$pageContext }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const textarea = w => w.findComponent(EditorBody).findComponent({ name: 'BmTextarea' })

describe('page-draft helpers', () => {
  it('toPageDraft gives draftFields and leaves a reopened draft without a source', () => {
    const state = { mode: 'reply', message: { from: 'a@b.example', to: 'x@y.example', cc: '', bcc: '', subject: 'Re: Hi', body: 'b'.repeat(300000), inReplyTo: '<m@x>', source: { folder: 'INBOX', uid: 3, mode: 'reply' } } }
    const d = toPageDraft(state)
    expect(s.check(draftFields, d).ok).toBe(true)
    expect(d.body).toHaveLength(200000)
    expect(d.source).toEqual({ folder: 'INBOX', uid: 3 })
    expect(toPageDraft({ mode: 'draft', message: { ...state.message, source: { folder: 'INBOX.Drafts', uid: 9, mode: 'draft' } } }).source).toBe(null)
  })

  it('insertAt puts text at the cursor, after a selection, or before the signature', () => {
    expect(insertAt('Hello world', 'big ', { cursor: { start: 6, end: 6 } }).body).toBe('Hello big world')
    expect(insertAt('Hello world', '!', { cursor: { start: 0, end: 5 } }).body).toBe('Hello! world')
    expect(insertAt('Hi\n\n-- \nJo', 'More', { sigStart: 2 })).toEqual({ body: 'Hi\nMore\n\n-- \nJo', at: 2, end: 7 })
    expect(insertAt('\n\nJo', 'Text', { sigStart: 0 }).body).toBe('Text\n\nJo')
    expect(insertAt('abc', 'x\r\ny', {}).body).toBe('abc\nx\ny')
  })

  it('insertAt top puts the text first with exactly one blank line after it', () => {
    const top = (body, text, sigStart) => insertAt(body, text, { at: 'top', sigStart }).body
    expect(top('', 'Hi')).toBe('Hi')
    expect(top('\n\n', 'Hi\n\n')).toBe('Hi')
    expect(top('Hello', 'Hi')).toBe('Hi\n\nHello')
    expect(top('\nHello', 'Hi\r\n')).toBe('Hi\n\nHello')
    expect(top('\n\n> quote', 'Hi\n\n\n')).toBe('Hi\n\n> quote')
    expect(top('\n\n\n\n> quote', 'Hi', 4)).toBe('Hi\n\n> quote')
    // Newlines inside the signature (it starts at 0) stay.
    expect(top('\n\nJo', 'Hi', 0)).toBe('Hi\n\nJo')
    expect(insertAt('\n\nJo', 'Hi', { at: 'top', sigStart: 0 })).toEqual({ body: 'Hi\n\nJo', at: 0, end: 2 })
  })

  it('identityFor accepts only the user\'s own entries', () => {
    expect(identityFor(identities, 'JOE@example.com')).toEqual({ index: 1, address: 'joe@example.com' })
    expect(identityFor(identities, 'sales@jo.example.com')).toEqual({ index: 2, address: 'sales@jo.example.com' })
    expect(identityFor(identities, 'eve@evil.example')).toBe(null)
    expect(identityFor(identities, '')).toBe(null)
  })
})

describe('compose page and $pageContext', () => {
  it('publishes the draft when loaded, updates it after edits and clears it on leave', async () => {
    const { w, pc } = await mountPage({ mode: 'reply' })
    expect(pc.view).toBe('compose')
    expect(pc.draft).toMatchObject({ mode: 'reply', from: 'quotes@jo.example.com', to: 'Maria Rossi <maria@example.it>', subject: 'Re: Quote', inReplyTo: '<m1@x>', source: { folder: 'INBOX', uid: 3 } })
    expect(pc.snapshot().draft.body).toBe(w.vm.state.message.body)

    w.vm.state.message.subject = 'Re: Quote, updated'
    await flushPromises()
    expect(pc.draft.subject).toBe('Re: Quote')
    await wait(PUBLISH_MS + 30)
    expect(pc.draft.subject).toBe('Re: Quote, updated')

    w.unmount()
    mounted.pop()
    expect(pc.view).toBe('')
    expect(pc.draft).toBe(null)
    expect(await pc.insert('late')).toBe(false)
  })

  it('insert puts text at the cursor the user left in the body, as one dirty change', async () => {
    const { w, pc } = await mountPage()
    w.vm.state.message.body = 'Hello world\n\nJo\nExample'
    await flushPromises()
    const t = textarea(w)
    t.vm.setSelection(6)
    t.vm.$emit('blur')
    w.vm.state.dirty = false
    expect(await pc.insert('big ')).toBe(true)
    expect(w.vm.state.message.body).toBe('Hello big world\n\nJo\nExample')
    expect(w.vm.state.dirty).toBe(true)
    // A second insert follows the first.
    await pc.insert('wide ')
    expect(w.vm.state.message.body).toBe('Hello big wide world\n\nJo\nExample')
  })

  it('insert with no cursor goes before the signature, and the signature still swaps on From change', async () => {
    const { w, pc } = await mountPage()
    expect(w.vm.state.message.body).toBe('\n\nJo\nExample')
    await pc.insert('Thanks for the quote.')
    expect(w.vm.state.message.body).toBe('Thanks for the quote.\n\nJo\nExample')
    w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
    await flushPromises()
    expect(w.vm.state.message.body).toBe('Thanks for the quote.\n\nJoe')
  })

  it('replace sets only the fields given and marks the draft dirty', async () => {
    const { w, pc } = await mountPage({ mode: 'reply' })
    const before = { ...w.vm.state.message }
    w.vm.state.dirty = false
    expect(await pc.replace({ subject: 'Re: Quote for ten mounts', cc: 'ops@example.it' })).toBe(true)
    expect(w.vm.state.message).toMatchObject({ subject: 'Re: Quote for ten mounts', cc: 'ops@example.it', to: before.to, body: before.body, from: before.from })
    expect(w.vm.state.dirty).toBe(true)
    await pc.replace({ body: 'Hi Maria,\r\n\r\nTen works.', to: 'maria@example.it' })
    expect(w.vm.state.message).toMatchObject({ body: 'Hi Maria,\n\nTen works.', to: 'maria@example.it', subject: 'Re: Quote for ten mounts' })
  })

  it('replace changes From only to one of the user\'s entries', async () => {
    const { w } = await mountPage()
    await w.vm.aiReplace({ from: 'joe@example.com' })
    expect(w.vm.state).toMatchObject({ identity: 1, fromComplete: true })
    expect(w.vm.state.message.from).toBe('joe@example.com')
    expect(w.vm.state.message.body).toBe('\n\nJoe')
    await w.vm.aiReplace({ from: 'sales@jo.example.com' })
    expect(w.vm.state.identity).toBe(2)
    expect(w.vm.state.message.from).toBe('sales@jo.example.com')
    await w.vm.aiReplace({ from: 'eve@evil.example', subject: 'Hi' })
    expect(w.vm.state.identity).toBe(2)
    expect(w.vm.state.message).toMatchObject({ from: 'sales@jo.example.com', subject: 'Hi' })
  })

  it('forgets the cursor when a signature swap changes the body', async () => {
    const { w, pc } = await mountPage()
    const t = textarea(w)
    // Typed, so the page tracks the signature range.
    t.vm.$emit('update:modelValue', 'Hello world\n\nJo\nExample')
    await flushPromises()
    t.vm.setSelection(17) // inside the old signature
    t.vm.$emit('blur')
    // From change in the UI: Jo\nExample becomes Joe.
    w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
    await flushPromises()
    expect(w.vm.cursor).toBe(null)
    await pc.insert('!')
    expect(w.vm.state.message.body).toBe('Hello world\n!\n\nJoe')

    // The same through replace({ from }).
    t.vm.setSelection(5)
    t.vm.$emit('blur')
    await w.vm.aiReplace({ from: 'jo@labs.example' })
    expect(w.vm.cursor).toBe(null)
    await pc.insert('?')
    expect(w.vm.state.message.body).toBe('Hello world\n!\n?\n\nJo\nExample')
  })

  it('keeps the cursor when a replace leaves the body alone', async () => {
    const { w } = await mountPage()
    textarea(w).vm.setSelection(0)
    textarea(w).vm.$emit('blur')
    await w.vm.aiReplace({ subject: 'Hi', from: 'jo@labs.example' })
    expect(w.vm.cursor).toEqual({ start: 0, end: 0 })
  })

  // Runs once shared/page-context.js lets replaceFields carry from.
  it.skipIf(!replaceFields.shape?.from)('$pageContext.replace({ from }) reaches compose', async () => {
    const { w, pc } = await mountPage()
    expect(await pc.replace({ from: 'joe@example.com' })).toBe(true)
    expect(w.vm.state.identity).toBe(1)
    expect(w.vm.state.message.from).toBe('joe@example.com')
    expect(w.vm.state.message.body).toBe('\n\nJoe')
    expect(w.vm.state.dirty).toBe(true)
    // Not one of the user's entries: From stays.
    expect(await pc.replace({ from: 'eve@evil.example' })).toBe(true)
    expect(w.vm.state.message.from).toBe('joe@example.com')
  })

  describe('insert at top (Open in compose)', () => {
    const focused = w => textarea(w).vm.sel

    it('reply: the text goes above the quote and the signature below it; From still swaps the signature', async () => {
      const { w, pc } = await mountPage({ mode: 'reply' })
      const before = w.vm.state.message.body
      expect(before).toMatch(/^\n\nOn .*wrote:\n> /)
      expect(before.endsWith('\n\nJC')).toBe(true)
      w.vm.state.dirty = false
      expect(await pc.insert('Hi Maria,\n\nTen works.\n', { at: 'top' })).toBe(true)
      const body = w.vm.state.message.body
      expect(body).toBe('Hi Maria,\n\nTen works.\n\n' + before.slice(2))
      expect(w.vm.state.dirty).toBe(true)
      expect(w.vm.cursor).toEqual({ start: 21, end: 21 })
      expect(focused(w)).toEqual({ start: 21, end: 21 })
      w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
      await flushPromises()
      expect(w.vm.state.message.body).toBe(body.replace(/\n\nJC$/, '\n\nJoe'))
      expect(w.vm.sigNotice).toBe('')
    })

    it('reply with the signature above the quote: text, signature, quote', async () => {
      const { w, pc } = await mountPage({ mode: 'reply', signature: { sigFirst: true } })
      const before = w.vm.state.message.body
      expect(before).toMatch(/^\n\nJC\n\nOn .*wrote:\n> /)
      await pc.insert('Ten works.', { at: 'top' })
      expect(w.vm.state.message.body).toBe('Ten works.' + before)
      w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
      await flushPromises()
      expect(w.vm.state.message.body).toBe('Ten works.' + before.replace(/^\n\nJC/, '\n\nJoe'))
    })

    it('forward: the text goes above the forwarded message', async () => {
      const { w, pc } = await mountPage({ mode: 'forward' })
      const before = w.vm.state.message.body
      await pc.insert('FYI, see below.', { at: 'top' })
      expect(w.vm.state.message.body).toBe('FYI, see below.\n\n' + before.replace(/^\n+/, ''))
      expect(w.vm.state.message.source).toEqual({ folder: 'INBOX', uid: 3, mode: 'forward' })
    })

    it('new: the text goes above the signature', async () => {
      const { w, pc } = await mountPage()
      await pc.insert('Hello Maria.', { at: 'top' })
      expect(w.vm.state.message.body).toBe('Hello Maria.\n\nJo\nExample')
      w.findComponent({ name: 'BmCombobox' }).vm.$emit('select', 1)
      await flushPromises()
      expect(w.vm.state.message.body).toBe('Hello Maria.\n\nJoe')
    })

    it('an empty body gets just the text', async () => {
      const { w, pc } = await mountPage({ signature: { enabled: false } })
      expect(w.vm.state.message.body).toBe('')
      await pc.insert('Hello.\n\n', { at: 'top' })
      expect(w.vm.state.message.body).toBe('Hello.')
      expect(w.vm.cursor).toEqual({ start: 6, end: 6 })
    })

    it('is refused until compose has loaded, then served once the body is in place', async () => {
      let finish
      const { w, pc } = await mountPage({ mode: 'reply', wait: false, init: q => new Promise(resolve => { finish = () => resolve(initResponse(q.mode)) }) })
      await flushPromises()
      expect(pc.serving).toBe(false)
      expect(await pc.insert('early', { at: 'top' })).toBe(false)
      await expect(w.vm.aiInsert('early', { at: 'top' })).rejects.toThrow(/loading/)
      const waiting = pc.whenServing(1000)
      finish()
      expect(await waiting).toBe(true)
      await pc.insert('Late but fine.', { at: 'top' })
      await flushPromises()
      await wait(PUBLISH_MS + 30)
      // Nothing after serve (focus, signature, From) overwrote it.
      expect(w.vm.state.message.body).toMatch(/^Late but fine\.\n\nOn .*wrote:\n> /)
      expect(w.vm.state.message.body.endsWith('\n\nJC')).toBe(true)
      expect(pc.draft.body).toBe(w.vm.state.message.body)
    })

    it('reply, insert at top, send: the source marks the original answered and the list is its folder', async () => {
      const push = vi.fn()
      const sent = []
      const { w, pc } = await mountPage({
        mode: 'reply', folder: 'Lists.FSB', sendBar: true, $router: { push },
        api: { 'compose.send': b => { sent.push(b); return { messageId: '<r1@jo.example.com>' } } }
      })
      expect(pc.serving).toBe(true)
      await pc.insert('Ten works.', { at: 'top' })
      await flushPromises()
      w.findAllComponents({ name: 'BmButton' }).find(b => b.props('icon') === 'send').vm.$emit('click')
      await flushPromises()
      expect(sent).toHaveLength(1)
      expect(sent[0].message.source).toEqual({ folder: 'Lists.FSB', uid: 3, mode: 'reply' })
      expect(sent[0].message.inReplyTo).toBe('<m1@x>')
      expect(sent[0].message.body).toMatch(/^Ten works\.\n\nOn .*wrote:\n> /)
      expect(push).toHaveBeenCalledWith('/?folder=Lists.FSB')
    })
  })

  it('works without $pageContext', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { w } = await mountPage({ pageContext: false })
    expect(w.vm.state.ready).toBe(true)
    w.vm.state.message.subject = 'Hello'
    await wait(PUBLISH_MS + 30)
    w.unmount()
    mounted.pop()
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
