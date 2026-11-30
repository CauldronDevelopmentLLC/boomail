// @vitest-environment happy-dom
// AttachmentsPanel and SendBar with the plugin stubs and kit stubs named
// after shared/kit-api.js.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'
import { createPluginStubs as baseStubs, apiError } from '#shared/plugins.js'
import composeMessages from '../../messages.js'
import coreMessages from '#layers/core/messages/en.js'
import AttachmentsPanel from '../../components/attachments/AttachmentsPanel.vue'
import SendBar from '../../components/send/SendBar.vue'
import { draftMessage } from './fixtures.js'
import { folders as folderTree, configureFolders, clearFolders } from '#layers/core/stores/folders.js'
import { noteRoute, resetListOrigin } from '#layers/core/lib/return-to-list.js'

const kit = {
  BmFileDrop: {
    props: ['label', 'multiple', 'paste', 'accept', 'disabled'], emits: ['files'],
    template: '<div class="drop" :data-label="label"><slot /></div>'
  },
  BmFileChip: {
    props: ['name', 'size', 'progress', 'error', 'href', 'removable'], emits: ['remove'],
    template: '<div class="chip" :data-name="name" :data-progress="progress" :data-error="error" @click="$emit(\'remove\')">{{ name }}</div>'
  },
  BmButton: {
    props: ['icon', 'label', 'title', 'variant', 'size', 'type', 'disabled', 'busy', 'pressed'], emits: ['click'],
    template: '<a class="btn" :data-icon="icon" :data-disabled="disabled ? 1 : 0" @click="!disabled && $emit(\'click\')">{{ label }}</a>'
  },
  BmDialog: {
    props: ['open', 'title', 'icon', 'size', 'closable'], emits: ['close'],
    template: '<div v-if="open" class="dialog"><slot /><slot name="actions" /></div>'
  },
  BmIcon: { props: ['name', 'size', 'title'], template: '<i :data-icon="name" />' }
}

const prefixed = (layer, m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [`${layer}.${k}`, v]))
const text = { ...prefixed('core', coreMessages), ...prefixed('compose', composeMessages) }
const createPluginStubs = opts => baseStubs({ messages: text, ...opts })

const file = (name, size = 10, type = 'text/plain') => new File(['x'.repeat(size)], name, { type })

// An upload stub that the test finishes by hand.
function uploadStub() {
  const pending = []
  let n = 0
  const fn = (files, opts) => new Promise((resolve, reject) => {
    const f = files[0]
    const id = `u${++n}`
    pending.push({
      file: f, opts,
      progress: (loaded) => opts.onProgress(loaded, f.size),
      done: () => resolve({ attachments: [{ id, name: f.name, size: f.size, type: f.type || 'application/octet-stream' }] }),
      fail: err => reject(err)
    })
    opts.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  })
  return { fn, pending }
}

describe('AttachmentsPanel', () => {
  function setup(extra = {}) {
    const up = uploadStub()
    const removed = []
    const stubs = createPluginStubs({
      reactive,
      api: { 'compose.upload': up.fn, 'compose.removeUpload': p => { removed.push(p.id) }, ...extra }
    })
    const w = mount(AttachmentsPanel, { props: { modelValue: [] }, global: { mocks: stubs.globals, stubs: kit } })
    return { w, up, removed, stubs }
  }

  it('uploads many files at once, each with its own progress', async () => {
    const { w, up } = setup()
    w.findComponent(kit.BmFileDrop).vm.$emit('files', [file('a.txt', 100), file('b.png', 200, 'image/png'), file('c.zip', 300)])
    await nextTick()
    expect(up.pending).toHaveLength(3)
    expect(w.findAll('.chip').map(c => c.attributes('data-progress'))).toEqual(['0', '0', '0'])
    expect(w.emitted('update:uploading').at(-1)).toEqual([3])
    up.pending[1].progress(100)
    await nextTick()
    expect(w.findAll('.chip')[1].attributes('data-progress')).toBe('50')
    up.pending[0].done()
    up.pending[1].done()
    await flushPromises()
    expect(w.emitted('update:modelValue').at(-1)[0].map(a => a.name)).toEqual(['a.txt', 'b.png'])
    expect(w.emitted('update:uploading').at(-1)).toEqual([1])
    up.pending[2].done()
    await flushPromises()
    expect(w.emitted('update:modelValue').at(-1)[0].map(a => a.id)).toEqual(['u1', 'u2', 'u3'])
    expect(w.emitted('update:uploading').at(-1)).toEqual([0])
  })

  it('removes a finished upload on the server', async () => {
    const { w, up, removed } = setup()
    w.findComponent(kit.BmFileDrop).vm.$emit('files', [file('a.txt'), file('b.txt')])
    await nextTick()
    up.pending.forEach(p => p.done())
    await flushPromises()
    await w.findAll('.chip')[0].trigger('click')
    await flushPromises()
    expect(removed).toEqual(['u1'])
    expect(w.findAll('.chip').map(c => c.text())).toEqual(['b.txt'])
    expect(w.emitted('update:modelValue').at(-1)[0].map(a => a.id)).toEqual(['u2'])
  })

  it('cancels an upload in progress', async () => {
    const { w, up, removed } = setup()
    w.findComponent(kit.BmFileDrop).vm.$emit('files', [file('big.iso', 1000)])
    await nextTick()
    await w.find('.chip').trigger('click')
    await flushPromises()
    expect(up.pending[0].opts.signal.aborted).toBe(true)
    expect(w.findAll('.chip')).toHaveLength(0)
    expect(removed).toEqual([])
  })

  it('shows an upload error on the chip', async () => {
    const { w, up } = setup()
    w.findComponent(kit.BmFileDrop).vm.$emit('files', [file('a.txt'), file('huge.bin')])
    await nextTick()
    up.pending[1].fail(apiError('TOO_LARGE', 'Too big.'))
    up.pending[0].done()
    await flushPromises()
    const chip = w.findAll('.chip')[1]
    expect(chip.attributes('data-error')).toBe('This file is over 40 MB.')
    expect(w.emitted('update:modelValue').at(-1)[0].map(a => a.name)).toEqual(['a.txt'])
  })

  it('does not upload a file that would pass the 40 MB limit', async () => {
    const { w, up } = setup()
    const big = { name: 'big.bin', size: 20e6, type: '' }
    w.findComponent(kit.BmFileDrop).vm.$emit('files', [big, { ...big, name: 'big-2.bin' }])
    await nextTick()
    expect(up.pending.map(p => p.file.name)).toEqual(['big.bin'])
    expect(w.findAll('.chip')[1].attributes('data-error')).toBe('This file does not fit in the 40 MB limit.')
  })

  it('names pasted images', async () => {
    const { w, up } = setup()
    w.findComponent(kit.BmFileDrop).vm.$emit('files', [new File(['png'], '', { type: 'image/png' })])
    await nextTick()
    expect(w.find('.chip').text()).toBe('pasted-image.png')
    expect(up.pending).toHaveLength(1)
  })

  it('shows uploads the page already has', async () => {
    const { w } = setup()
    await w.setProps({ modelValue: [{ id: 'f1', name: 'quote.pdf', size: 212000, type: 'application/pdf' }] })
    expect(w.findAll('.chip').map(c => c.text())).toEqual(['quote.pdf'])
  })
})

describe('SendBar', () => {
  function setup({ api = {}, props = {} } = {}) {
    const stubs = createPluginStubs({
      reactive,
      api: {
        'compose.send': () => ({ messageId: '<m1@x>' }),
        'compose.saveDraft': () => ({ folder: 'INBOX.Drafts', uid: 9, savedAt: '2026-11-15T10:51:00Z' }),
        'compose.removeUpload': () => undefined,
        'compose.discardDraft': () => undefined,
        ...api
      }
    })
    const w = mount(SendBar, {
      props: { draftId: 'd1', message: draftMessage(), attachments: [], autosave: false, ...props },
      global: { mocks: stubs.globals, stubs: kit }
    })
    const btn = icon => w.find(`.btn[data-icon="${icon}"]`)
    return { w, stubs, btn }
  }

  it('sends the message with the upload ids', async () => {
    const atts = [{ id: 'u1', name: 'a.pdf', size: 340000, type: 'application/pdf' }]
    const { w, stubs, btn } = setup({ props: { attachments: atts } })
    await btn('send').trigger('click')
    await flushPromises()
    const call = stubs.calls.find(c => c.id === 'compose.send')
    expect(call.args[0]).toMatchObject({ draftId: 'd1', message: { attachments: ['u1'], to: 'Maria Rossi <maria@example.it>' } })
    expect(w.emitted('sent')).toEqual([['<m1@x>']])
    expect(stubs.toasts.at(-1)).toMatchObject({ message: 'Message sent.', kind: 'success' })
  })

  it('says in the UI language that the mail server refused the sender', async () => {
    const msg = 'The mail server refused to send from quotes@jo.example.com. Your login does not own this address. The server said: 553 5.7.1 rejected'
    const { w, btn } = setup({
      api: { 'compose.send': () => { throw apiError('SENDER_REFUSED', msg, 'from') } },
      props: { message: draftMessage({ from: 'quotes@jo.example.com' }) }
    })
    await btn('send').trigger('click')
    await flushPromises()
    const alert = w.find('[role="alert"]')
    expect(alert.text()).toBe(text['compose.sendError.sender'].replace('{from}', 'quotes@jo.example.com'))
    expect(alert.text()).not.toContain('553 5.7.1')
    expect(w.emitted('error')[0][0]).toMatchObject({ code: 'SENDER_REFUSED', field: 'from' })
    expect(w.emitted('sent')).toBeUndefined()
  })

  it('says which address was refused even without a server message', async () => {
    const { w, btn } = setup({
      api: { 'compose.send': () => { throw apiError('SENDER_REFUSED') } },
      props: { message: draftMessage({ from: 'quotes@jo.example.com' }) }
    })
    await btn('send').trigger('click')
    await flushPromises()
    expect(w.find('[role="alert"]').text()).toBe('Not sent. The mail server refused to send from quotes@jo.example.com.')
  })

  it('blocks send over 40 MB and while files upload, and shows the budget', async () => {
    const { w, btn } = setup({ props: { attachments: [{ id: 'u1', name: 'a', size: 9.8e6, type: '' }] } })
    expect(w.find('.size').text()).toMatch(/^Size 13(\.\d)? MB of 40 MB\. 2\d(\.\d)? MB left$/)
    expect(btn('send').attributes('data-disabled')).toBe('0')
    await w.setProps({ uploading: 2 })
    expect(btn('send').attributes('data-disabled')).toBe('1')
    expect(w.find('.status').text()).toBe('Uploading 2 files')
    await w.setProps({ uploading: 1 })
    expect(w.find('.status').text()).toBe('Uploading 1 file')
    await w.setProps({ uploading: 0, attachments: [{ id: 'u1', name: 'a', size: 31e6, type: '' }] })
    expect(btn('send').attributes('data-disabled')).toBe('1')
    expect(w.find('.size').classes()).toContain('over')
    expect(w.find('.size').text()).toContain('Remove attachments to send.')
  })

  it('saves the draft on the button and shows the time', async () => {
    const { w, stubs, btn } = setup()
    await btn('saveDraft').trigger('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'compose.saveDraft').args).toEqual([{ id: 'd1' }, { ...draftMessage(), attachments: [] }])
    expect(w.find('.status').text()).toMatch(/^Saved \d\d:\d\d$/)
    expect(stubs.toasts.at(-1).message).toBe('Draft saved.')
  })

  it('autosaves every 30 s while the text changes', async () => {
    vi.useFakeTimers()
    try {
      const save = vi.fn(() => ({ folder: 'INBOX.Drafts', uid: 9, savedAt: '2026-11-15T10:51:00Z' }))
      const message = reactive(draftMessage())
      const { w } = setup({ api: { 'compose.saveDraft': save }, props: { message, autosave: true } })
      await vi.advanceTimersByTimeAsync(30000)
      expect(save).not.toHaveBeenCalled()
      message.body += 'More text.'
      await nextTick()
      await vi.advanceTimersByTimeAsync(29000)
      expect(save).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1000)
      expect(save).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(30000)
      expect(save).toHaveBeenCalledTimes(1)
      w.unmount()
      message.body += 'x'
      await vi.advanceTimersByTimeAsync(60000)
      expect(save).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('discards after a confirm: removes uploads and deletes the saved draft for good', async () => {
    const atts = [{ id: 'u1', name: 'a', size: 1, type: '' }, { id: 'u2', name: 'b', size: 1, type: '' }]
    const message = draftMessage({ source: { folder: 'INBOX.Drafts', uid: 3, mode: 'draft' } })
    const { w, stubs, btn } = setup({ props: { attachments: atts, message } })
    await btn('delete').trigger('click')
    expect(w.find('.dialog').text()).toContain('You cannot undo this.')
    await w.findAll('.dialog .btn[data-icon="delete"]')[0].trigger('click')
    await flushPromises()
    expect(stubs.calls.filter(c => c.id === 'compose.removeUpload').map(c => c.args[0].id)).toEqual(['u1', 'u2'])
    expect(stubs.calls.find(c => c.id === 'compose.discardDraft').args.slice(0, 2)).toEqual([{ id: 'd1' }, { folder: 'INBOX.Drafts', uid: 3 }])
    expect(stubs.calls.some(c => c.id === 'mail.actions')).toBe(false) // never to Trash
    expect(w.emitted('discarded')).toHaveLength(1)
  })

  it('discards a new message without a source query', async () => {
    const { w, stubs, btn } = setup()
    await btn('delete').trigger('click')
    await w.findAll('.dialog .btn[data-icon="delete"]')[0].trigger('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'compose.discardDraft').args.slice(0, 2)).toEqual([{ id: 'd1' }, {}])
    expect(stubs.calls.some(c => c.id === 'mail.actions')).toBe(false)
  })

  it('keeps writing when the confirm is cancelled', async () => {
    const { w, btn } = setup()
    await btn('delete').trigger('click')
    await w.find('.dialog .btn[data-icon="cancel"]').trigger('click')
    expect(w.find('.dialog').exists()).toBe(false)
    expect(w.emitted('discarded')).toBeUndefined()
  })

  it('works from the compose page state without props', async () => {
    const compose = reactive({
      ready: false, draftId: 'd7', message: draftMessage({ source: { folder: 'INBOX', uid: 42, mode: 'reply' } }),
      attachments: [], maxBytes: 40960000, errors: {}, dirty: false, fromComplete: true
    })
    const stubs = createPluginStubs({
      reactive,
      api: {
        'compose.upload': files => ({ attachments: [{ id: 'u5', name: files[0].name, size: files[0].size, type: 'text/plain' }] }),
        'compose.send': () => { throw apiError('RECIPIENT_REFUSED', 'The mail server refused bo@example.com. Nothing was sent.', 'cc') }
      }
    })
    const push = vi.fn()
    const Page = {
      components: { AttachmentsPanel, SendBar },
      provide: () => ({ compose }),
      template: '<div><attachments-panel /><send-bar :autosave="false" /></div>'
    }
    const w = mount(Page, { global: { mocks: { ...stubs.globals, $router: { push } }, stubs: kit } })
    const bar = w.findComponent(SendBar)
    expect(bar.find('.btn[data-icon="send"]').attributes('data-disabled')).toBe('1') // not ready yet
    compose.ready = true
    await nextTick()
    expect(bar.find('.btn[data-icon="send"]').attributes('data-disabled')).toBe('0')
    compose.fromComplete = false
    await nextTick()
    expect(bar.find('.btn[data-icon="send"]').attributes('data-disabled')).toBe('1')
    compose.fromComplete = true

    w.findComponent(kit.BmFileDrop).vm.$emit('files', [file('a.txt', 5)])
    await nextTick()
    expect(compose.uploading).toBe(1)
    await flushPromises()
    expect(compose.uploading).toBe(0)
    expect(compose.attachments.map(a => a.id)).toEqual(['u5'])

    await bar.find('.btn[data-icon="send"]').trigger('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'compose.send').args[0]).toMatchObject({ draftId: 'd7', message: { attachments: ['u5'] } })
    expect(compose.errors.cc).toBe(text['compose.fieldError.recipientRefused'])
    expect(bar.find('[role="alert"]').text()).toBe(text['compose.sendError.recipient'])
    expect(push).not.toHaveBeenCalled()
  })

  describe('after send', () => {
    async function sendWith(message, back = null) {
      window.history.replaceState({ back }, '')
      const push = vi.fn()
      const stubs = createPluginStubs({ reactive, api: { 'compose.send': () => ({ messageId: '<m@x>' }) } })
      const w = mount(SendBar, {
        props: { draftId: 'd1', message, autosave: false },
        global: { mocks: { ...stubs.globals, $router: { push } }, stubs: kit }
      })
      await w.find('.btn[data-icon="send"]').trigger('click')
      await flushPromises()
      w.unmount()
      return push
    }

    it('opens the list of the answered message\'s folder', async () => {
      const push = await sendWith(draftMessage({ source: { folder: 'Lists.FSB', uid: 42, mode: 'reply' } }), '/message?folder=Lists.FSB&uid=42')
      expect(push).toHaveBeenCalledWith('/?folder=Lists.FSB')
    })

    it('opens the list the user came from', async () => {
      expect(await sendWith(draftMessage(), '/?folder=Lists.FSB')).toHaveBeenCalledWith('/?folder=Lists.FSB')
      expect(await sendWith(draftMessage(), '/message?folder=Archive&uid=3')).toHaveBeenCalledWith('/?folder=Archive')
    })

    it('opens INBOX\'s list when it does not know where the user came from', async () => {
      expect(await sendWith(draftMessage(), '/options')).toHaveBeenCalledWith('/')
      expect(await sendWith(draftMessage(), null)).toHaveBeenCalledWith('/')
    })
  })

  describe('after discard and Save draft', () => {
    afterEach(() => resetListOrigin())
    function bar(message, api = {}, $route = undefined) {
      const push = vi.fn()
      const stubs = createPluginStubs({
        reactive,
        api: {
          'compose.discardDraft': () => undefined,
          'compose.saveDraft': () => ({ folder: 'INBOX.Drafts', uid: 30, savedAt: '2026-11-16T10:51:00Z' }),
          ...api
        }
      })
      const w = mount(SendBar, {
        props: { draftId: 'd1', message, autosave: false },
        global: { mocks: { ...stubs.globals, $router: { push }, ...($route ? { $route } : {}) }, stubs: kit }
      })
      return { w, push, stubs }
    }

    it('discarding a reply opens the list of the answered message\'s folder, not the message', async () => {
      window.history.replaceState({ back: '/?folder=Other' }, '')
      const { w, push } = bar(draftMessage({ source: { folder: 'Lists.FSB', uid: 42, mode: 'reply' } }))
      await w.vm.discard()
      await flushPromises()
      expect(push).toHaveBeenCalledWith('/?folder=Lists.FSB')
    })

    it('discarding a draft reopened from Drafts opens the Drafts list', async () => {
      window.history.replaceState({ back: null }, '')
      const $route = { query: { mode: 'draft', folder: 'INBOX.Drafts', uid: '12' } }
      const { w, push } = bar(draftMessage(), {}, $route)
      await w.vm.discard()
      await flushPromises()
      expect(push).toHaveBeenCalledWith('/?folder=INBOX.Drafts')
    })

    it('discarding a new message opens the last list the user was in, else INBOX', async () => {
      window.history.replaceState({ back: null }, '')
      noteRoute({ path: '/', query: { folder: 'Archive' } })
      noteRoute({ path: '/options/compose', query: {} })
      let b = bar(draftMessage())
      await b.w.vm.discard()
      await flushPromises()
      expect(b.push).toHaveBeenCalledWith('/?folder=Archive')
      resetListOrigin()
      b = bar(draftMessage())
      await b.w.vm.discard()
      await flushPromises()
      expect(b.push).toHaveBeenCalledWith('/')
    })

    it('Save draft opens the list after the draft is saved', async () => {
      window.history.replaceState({ back: null }, '')
      noteRoute({ path: '/message', query: { folder: 'Lists.FSB', uid: '4' } })
      const { w, push, stubs } = bar(draftMessage())
      await w.find('.btn[data-icon="saveDraft"]').trigger('click')
      await flushPromises()
      expect(stubs.calls.some(c => c.id === 'compose.saveDraft')).toBe(true)
      expect(push).toHaveBeenCalledWith('/?folder=Lists.FSB')
      expect(w.emitted('saved')).toHaveLength(1)
    })

    it('Save draft of a reopened draft opens the Drafts list', async () => {
      const $route = { query: { mode: 'draft', folder: 'INBOX.Drafts', uid: '12' } }
      const { w, push } = bar(draftMessage(), {}, $route)
      await w.find('.btn[data-icon="saveDraft"]').trigger('click')
      await flushPromises()
      expect(push).toHaveBeenCalledWith('/?folder=INBOX.Drafts')
    })

    it('stays in compose when Save draft fails', async () => {
      const { w, push, stubs } = bar(draftMessage(), { 'compose.saveDraft': () => { throw apiError('MAIL_SERVER', 'Disk full.') } })
      await w.find('.btn[data-icon="saveDraft"]').trigger('click')
      await flushPromises()
      expect(push).not.toHaveBeenCalled()
      expect(stubs.toasts.at(-1).kind).toBe('error')
    })
  })

  it('(a) takes a reopened draft from the URL when compose.init gives no source', async () => {
    const stubs = createPluginStubs({
      reactive,
      api: {
        'compose.saveDraft': () => ({ folder: 'INBOX.Drafts', uid: 30, savedAt: '2026-11-16T10:51:00Z' }),
        'compose.discardDraft': () => undefined
      }
    })
    const $route = { query: { mode: 'draft', folder: 'INBOX.Drafts', uid: '12' } }
    const w = mount(SendBar, {
      props: { draftId: 'd1', message: draftMessage(), autosave: false, navigate: false },
      global: { mocks: { ...stubs.globals, $route }, stubs: kit }
    })
    await w.find('.btn[data-icon="saveDraft"]').trigger('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'compose.saveDraft').args[1].source).toEqual({ folder: 'INBOX.Drafts', uid: 12, mode: 'draft' })
    await w.find('.btn[data-icon="delete"]').trigger('click')
    await w.findAll('.dialog .btn[data-icon="delete"]')[0].trigger('click')
    await flushPromises()
    expect(stubs.calls.find(c => c.id === 'compose.discardDraft').args.slice(0, 2)).toEqual([{ id: 'd1' }, { folder: 'INBOX.Drafts', uid: 12 }])
  })

  it('(b) discard waits for a save that is still running, then deletes', async () => {
    let finish
    const order = []
    const stubs = createPluginStubs({
      reactive,
      api: {
        'compose.saveDraft': () => new Promise(r => { finish = () => { order.push('saved'); r({ folder: 'INBOX.Drafts', uid: 31, savedAt: '2026-11-16T10:51:00Z' }) } }),
        'compose.discardDraft': () => { order.push('discard') }
      }
    })
    const w = mount(SendBar, { props: { draftId: 'd1', message: draftMessage(), autosave: false, navigate: false }, global: { mocks: stubs.globals, stubs: kit } })
    w.find('.btn[data-icon="saveDraft"]').trigger('click')
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    await w.find('.btn[data-icon="delete"]').trigger('click')
    w.findAll('.dialog .btn[data-icon="delete"]')[0].trigger('click')
    await flushPromises()
    expect(order).toEqual([])
    finish()
    await flushPromises()
    expect(order).toEqual(['saved', 'discard'])
  })

  it('refreshes the folder counts after discard', async () => {
    const list = vi.fn(() => ({ delimiter: '.', folders: [] }))
    const stubs = createPluginStubs({ reactive, api: { 'compose.discardDraft': () => undefined, 'folders.list': list } })
    configureFolders({ api: stubs.$api })
    folderTree.loaded = true
    try {
      const w = mount(SendBar, { props: { draftId: 'd1', message: draftMessage(), autosave: false, navigate: false }, global: { mocks: stubs.globals, stubs: kit } })
      await w.find('.btn[data-icon="delete"]').trigger('click')
      await w.findAll('.dialog .btn[data-icon="delete"]')[0].trigger('click')
      await flushPromises()
      expect(list).toHaveBeenCalled()
    } finally {
      clearFolders()
      configureFolders({ api: null })
    }
  })
})
