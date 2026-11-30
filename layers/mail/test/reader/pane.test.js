// @vitest-environment happy-dom
// The reader pane with the plugin stubs and kit widget stubs.

import { describe, it, expect, beforeEach, vi } from 'vitest'

// The print page calls Nuxt's definePageMeta macro, which Nuxt removes at build.
const pageMeta = vi.hoisted(() => {
  const calls = []
  globalThis.definePageMeta = meta => { calls.push(meta) }
  return calls
})
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import ReaderPane from '../../components/reader/ReaderPane.vue'
import ReaderBody from '../../components/reader/ReaderBody.vue'
import ReaderSourceDialog from '../../components/reader/ReaderSourceDialog.vue'
import PrintPage from '../../pages/message/print.vue'
import messages from '../../lib/reader/messages.js'
import { kitStubs } from '../list/kit-stubs.js'
import { mailList, clearMailList } from '../../stores/list.js'

const flags = (o = {}) => ({ seen: false, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false, ...o })
const noList = { id: null, post: null, help: null, subscribe: null, unsubscribe: null, archive: null, owner: null }

function msg(o = {}) {
  return {
    folder: 'INBOX', uid: 5, uidValidity: 1, messageId: '<m@x>', inReplyTo: null, references: [],
    from: [{ name: 'Ann', address: 'ann@example.com' }], to: [{ name: '', address: 'test@example.com' }], cc: [], replyTo: [],
    date: '2026-11-01T10:00:00.000Z', subject: 'Hello', priority: 'normal', flags: flags(),
    dateOffset: null, show: 'text', html: null, text: 'Hi\n> quoted\n>> deeper\nsee https://example.org/x.', charsetNotice: null,
    parts: [], list: noList, mdn: null, ...o
  }
}

const FOLDERS = [
  { path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 3, unseen: 1, subscribed: true, noSelect: false },
  { path: 'Lists', name: 'Lists', parent: null, level: 0, role: null, total: 0, unseen: 0, subscribed: true, noSelect: true },
  { path: 'Lists.FSB', name: 'FSB', parent: 'Lists', level: 1, role: null, total: 3, unseen: 0, subscribed: true, noSelect: false }
]

let stubs, message, actions, router

function setup(m = msg(), api = {}) {
  message = m
  actions = []
  router = { push: p => router.pushed.push(p), resolve: p => ({ href: '/boomail' + p }), pushed: [] }
  stubs = createPluginStubs({
    reactive,
    messages: Object.fromEntries(Object.entries(messages).map(([k, v]) => [`mail.${k}`, v])),
    prefs: { ...defaultPrefs(), list: { ...defaultPrefs().list, threadFolders: ['INBOX'] } },
    api: {
      'mail.get': () => structuredClone(message),
      'mail.actions': body => { actions.push(body); return { count: 1, next: 6, previous: 4 } },
      'mail.mdn': () => undefined,
      'mail.source': () => 'From: ann@example.com\r\n\r\nHi',
      ...api
    }
  })
  return mount(ReaderPane, {
    props: { folder: 'INBOX', uid: 5, folders: FOLDERS },
    global: { mocks: { ...stubs.globals, $router: router }, stubs: kitStubs }
  })
}

const button = (w, action) => w.find(`[data-action="${action}"]`)
const btnC = (w, action) => w.findAllComponents(kitStubs.BmButton).find(c => c.attributes('data-action') === action)
const click = async (w, action) => {
  w.findAllComponents(kitStubs.BmButton).find(c => c.attributes('data-action') === action).vm.$emit('click')
  await flushPromises()
}

describe('ReaderPane', () => {
  beforeEach(() => { document.body.innerHTML = '' })

  it('shows the headers and plain text with quotes and links', async () => {
    const w = setup()
    await flushPromises()
    expect(w.find('.subject').text()).toBe('Hello')
    expect(w.find('dd.from').text()).toBe('Ann <ann@example.com>')
    const lines = w.findAll('.text .line')
    expect(lines[1].classes()).toContain('quote1')
    expect(lines[2].classes()).toContain('quote2')
    const a = w.find('.text a')
    expect(a.attributes()).toMatchObject({ href: 'https://example.org/x', target: '_blank', rel: 'noopener noreferrer' })
    expect(w.find('iframe').exists()).toBe(false)
  })

  it('marks the message read and learns next and previous in the list order', async () => {
    const w = setup()
    await flushPromises()
    const { field, dir } = defaultPrefs().list.sort
    expect(actions[0]).toEqual({ folder: 'INBOX', uids: [5], action: 'seen', sort: field, dir, thread: true })
    expect(w.emitted('changed')).toHaveLength(1)
    expect(w.vm.next).toBe(6)
    expect(w.vm.previous).toBe(4)
  })

  it('asks for neighbours in the current list sort', async () => {
    const w = setup()
    await stubs.$prefs.set('list', { ...stubs.$prefs.get('list'), sort: { field: 'subject', dir: 'asc' } })
    await flushPromises()
    expect(actions[0]).toMatchObject({ action: 'seen', sort: 'subject', dir: 'asc', thread: true })
    w.unmount()
  })

  it('does not report a change for a message that was already read', async () => {
    const w = setup(msg({ flags: flags({ seen: true }) }))
    await flushPromises()
    expect(actions).toHaveLength(1)
    expect(w.emitted('changed')).toBeUndefined()
  })

  it('has no Delete and next button', async () => {
    const w = setup()
    await flushPromises()
    expect(button(w, 'delete-next').exists()).toBe(false)
    expect(w.text()).not.toContain('Delete and next')
  })

  it('deletes and goes back to the list', async () => {
    const w = setup()
    await flushPromises()
    await click(w, 'delete')
    expect(actions[1]).toMatchObject({ action: 'delete', uids: [5] })
    expect(w.emitted('open').at(-1)).toEqual([null])
    expect(stubs.toasts.at(-1).kind).toBe('success')
  })

  it('moves with the folder dropdown and goes back to the list', async () => {
    clearMailList()
    const w = setup()
    await flushPromises()
    const select = w.findComponent(kitStubs.BmSelect)
    // Subscribed folders in order, without this folder; nothing picked yet.
    expect(select.props('options').map(o => [o.value, !!o.disabled])).toEqual([['', true], ['Lists', true], ['Lists.FSB', false]])
    expect(select.props('modelValue')).toBe('')
    expect(btnC(w, 'move').props('disabled')).toBe(true)
    select.vm.$emit('update:modelValue', 'Lists.FSB')
    await flushPromises()
    expect(mailList.moveTarget).toBe('Lists.FSB') // remembered, shared with the list
    expect(btnC(w, 'move').props('disabled')).toBe(false)
    await click(w, 'move')
    expect(actions[1]).toMatchObject({ action: 'move', target: 'Lists.FSB', uids: [5] })
    expect(w.emitted('open').at(-1)).toEqual([null])
    expect(stubs.toasts.at(-1).message).toBe('Moved to FSB.')
    expect(w.findAllComponents(kitStubs.BmMenuButton).map(m => m.props('icon'))).toEqual(['more'])
  })

  it('the phone menu lists the actions with icons; Move to opens a dialog that moves', async () => {
    clearMailList()
    const w = setup()
    await flushPromises()
    const menu = w.findComponent(kitStubs.BmMenuButton)
    expect(menu.props('align')).toBe('end')
    expect(menu.props('items').map(i => [i.id, i.icon, i.label])).toEqual([
      ['move', 'move', 'Move to…'],
      ['unseen', 'markRead', 'Read'],
      ['delete', 'delete', 'Delete'],
      ['show-images', 'showImages', 'Show images'],
      ['source', 'viewSource', 'Raw'],
      ['print', 'print', 'Print']
    ])
    const dialog = () => w.findComponent({ name: 'MailMoveDialog' })
    expect(dialog().props('open')).toBe(false)
    menu.vm.$emit('select', 'move')
    await flushPromises()
    expect(dialog().props('open')).toBe(true)
    dialog().vm.$emit('move', 'Lists.FSB')
    await flushPromises()
    expect(dialog().props('open')).toBe(false)
    expect(actions[1]).toMatchObject({ action: 'move', target: 'Lists.FSB', uids: [5] })
  })

  it('the phone menu marks unread', async () => {
    const w = setup()
    await flushPromises()
    w.findComponent(kitStubs.BmMenuButton).vm.$emit('select', 'unseen')
    await flushPromises()
    expect(actions[1].action).toBe('unseen')
    const item = w.findComponent(kitStubs.BmMenuButton).props('items').find(i => i.id === 'unseen')
    expect(item).toMatchObject({ icon: 'markUnread', label: 'Unread' })
  })

  it('marks unread, and has no Flag button', async () => {
    const w = setup()
    await flushPromises()
    expect(button(w, 'flag').exists()).toBe(false)
    expect(w.findAllComponents(kitStubs.BmButton).some(c => ['flag', 'unflag'].includes(c.props('icon')))).toBe(false)
    expect(btnC(w, 'unseen').props()).toMatchObject({ label: 'Read', icon: 'markRead', title: 'Mark this message unread.', pressed: false })
    await click(w, 'unseen')
    expect(actions[1].action).toBe('unseen')
    expect(w.vm.message.flags.seen).toBe(false)
    expect(w.emitted('changed')).toHaveLength(2)
    // Now pressed, showing Unread; a click marks it read again. Staying on the page does not.
    expect(btnC(w, 'unseen').props()).toMatchObject({ label: 'Unread', icon: 'markUnread', title: 'Mark this message read again.', pressed: true })
    expect(actions).toHaveLength(2)
    await click(w, 'unseen')
    expect(actions[2].action).toBe('seen')
    expect(w.vm.message.flags.seen).toBe(true)
    expect(w.emitted('changed')).toHaveLength(3)
    expect(btnC(w, 'unseen').props()).toMatchObject({ label: 'Read', icon: 'markRead', pressed: false })
  })

  it('labels Unread, Raw and Print (phones hide the labels)', async () => {
    const w = setup()
    await flushPromises()
    expect(btnC(w, 'source').props()).toMatchObject({ label: 'Raw', title: 'Show the raw message.' })
    expect(btnC(w, 'print').props()).toMatchObject({ label: 'Print', title: 'Print this message.' })
  })

  it('shows no flag marker for a flagged message', async () => {
    const w = setup(msg({ flags: flags({ flagged: true }) }))
    await flushPromises()
    expect(w.findAllComponents(kitStubs.BmIcon).some(c => ['flag', 'flagged', 'unflag'].includes(c.props('name')))).toBe(false)
  })

  it('shows an error toast when an action fails', async () => {
    const w = setup(msg(), {
      'mail.actions': body => {
        if (body.action === 'delete') throw apiError('MAIL_SERVER', 'IMAP is down')
        return { count: 1, next: null, previous: null }
      }
    })
    await flushPromises()
    await click(w, 'delete')
    expect(stubs.toasts.at(-1)).toMatchObject({ kind: 'error' })
    expect(stubs.toasts.at(-1).message).toContain('IMAP is down')
  })

  it('shows a load error with a retry button', async () => {
    let fail = true
    const w = setup(msg(), { 'mail.get': () => { if (fail) throw apiError('NOT_FOUND', 'Message not found.'); return msg() } })
    await flushPromises()
    expect(w.findComponent(kitStubs.BmEmptyState).props('text')).toBe('Message not found.')
    fail = false
    w.findAllComponents(kitStubs.BmButton).find(c => c.props('icon') === 'refresh').vm.$emit('click')
    await flushPromises()
    expect(w.find('.subject').text()).toBe('Hello')
  })

  it('asks before sending a read receipt', async () => {
    const w = setup(msg({ mdn: { to: { name: 'Bob', address: 'bob@example.com' } } }))
    await flushPromises()
    expect(w.text()).toContain('Bob asks for a read receipt.')
    expect(stubs.calls.some(c => c.id === 'mail.mdn')).toBe(false)
    await click(w, 'send-receipt')
    expect(stubs.calls.filter(c => c.id === 'mail.mdn')[0].args[0]).toEqual({ folder: 'INBOX', uid: 5 })
    expect(button(w, 'send-receipt').exists()).toBe(false)
  })

  it('ignores a read receipt request without sending', async () => {
    const w = setup(msg({ mdn: { to: { name: '', address: 'bob@example.com' } } }))
    await flushPromises()
    await click(w, 'ignore-receipt')
    expect(button(w, 'send-receipt').exists()).toBe(false)
    expect(stubs.calls.some(c => c.id === 'mail.mdn')).toBe(false)
  })

  it('shows cleaned HTML in a sandboxed iframe without allow-scripts', async () => {
    const html = '<p onclick="x()">Hi</p><script>alert(1)</script><img src="https://t.example/p.gif"><img src="cid:logo@x">'
    const w = setup(msg({
      show: 'html', html,
      parts: [{ part: '2', filename: 'logo.png', contentType: 'image/png', size: 70, inline: true, contentId: 'logo@x' },
        { part: '3', filename: 'a.pdf', contentType: 'application/pdf', size: 30, inline: false, contentId: null }]
    }))
    await flushPromises()
    const frame = w.find('iframe')
    expect(frame.attributes('sandbox')).toBe('allow-same-origin allow-popups allow-popups-to-escape-sandbox')
    expect(frame.attributes('sandbox')).not.toContain('allow-scripts')
    const doc = frame.attributes('srcdoc')
    expect(doc).not.toMatch(/<script|onclick|t\.example/)
    expect(doc).toContain('part=2')
    // The cid image is in the body, so only the PDF is a chip.
    const chips = w.findAllComponents(kitStubs.BmFileChip)
    expect(chips.map(c => c.props('name'))).toEqual(['a.pdf'])
    expect(chips[0].props('href')).toContain('download=1')

    // Show images sits in the toolbar; no hidden-images text anywhere.
    const show = btnC(w, 'show-images')
    expect(show.props('label')).toBe('Images')
    expect(show.props('title')).toBe('Show the remote images in this message.')
    expect(w.find('.reader-toolbar [data-action="show-images"]').exists()).toBe(true)
    expect(w.text()).not.toMatch(/hidden/i)
    expect(show.props('pressed')).toBe(false)
    await click(w, 'show-images')
    expect(w.find('iframe').attributes('srcdoc')).toContain('https://t.example/p.gif')
    // A toggle: now pressed; a second click blocks them again.
    const hide = btnC(w, 'show-images')
    expect(hide.props('label')).toBe('Images')
    expect(hide.props('pressed')).toBe(true)
    expect(hide.props('title')).toBe('Hide the remote images in this message again.')
    await click(w, 'show-images')
    expect(w.find('iframe').attributes('srcdoc')).not.toContain('t.example')
    expect(btnC(w, 'show-images').props('label')).toBe('Images')
    expect(btnC(w, 'show-images').props('pressed')).toBe(false)
  })

  it('shows images per message: a new message starts with them blocked', async () => {
    message = msg({ show: 'html', html: '<img src="https://t.example/p.gif">' })
    const w = setup(message)
    await flushPromises()
    await click(w, 'show-images')
    expect(btnC(w, 'show-images').props('pressed')).toBe(true)
    message = msg({ uid: 6, show: 'html', html: '<img src="https://t.example/q.gif">' })
    await w.setProps({ uid: 6 })
    await flushPromises()
    expect(btnC(w, 'show-images').props('pressed')).toBe(false)
    expect(w.find('iframe').attributes('srcdoc')).not.toContain('t.example')
  })

  it('keeps Show images on through plain text, greyed out there', async () => {
    const w = setup(msg({ show: 'html', html: '<p>Rich</p><img src="https://t.example/p.gif">', text: 'Plain' }))
    await flushPromises()
    await click(w, 'show-images')
    const tabs = w.findComponent(kitStubs.BmTabs)
    tabs.vm.$emit('update:modelValue', 'text')
    await flushPromises()
    let b = btnC(w, 'show-images')
    expect(b.props('label')).toBe('Images')
    expect(b.props('pressed')).toBe(true)
    expect(b.props('disabled')).toBe(true)
    expect(b.props('title')).toBe('Images show only in the HTML view.')
    tabs.vm.$emit('update:modelValue', 'html')
    await flushPromises()
    b = btnC(w, 'show-images')
    expect(b.props('pressed')).toBe(true)
    expect(b.props('disabled')).toBe(false)
    expect(w.find('iframe').attributes('srcdoc')).toContain('https://t.example/p.gif')
  })

  it('greys out Show images in plain text when it is off', async () => {
    const w = setup(msg({ show: 'html', html: '<img src="https://t.example/p.gif">', text: 'Plain' }))
    await flushPromises()
    w.findComponent(kitStubs.BmTabs).vm.$emit('update:modelValue', 'text')
    await flushPromises()
    const b = btnC(w, 'show-images')
    expect(b.props('label')).toBe('Images')
    expect(b.props('pressed')).toBe(false)
    expect(b.props('disabled')).toBe(true)
  })

  it('greys out Show images when there is nothing to show', async () => {
    for (const m of [msg(), msg({ show: 'html', html: '<p>No images</p>' })]) {
      const w = setup(m)
      await flushPromises()
      const b = btnC(w, 'show-images')
      expect(b.props('disabled')).toBe(true)
      expect(b.props('title')).toBe('This message has no remote images.')
      w.unmount()
    }
  })

  it('uses one kit size for every toolbar control', async () => {
    const w = setup(msg({ show: 'html', html: '<img src="https://t.example/p.gif">' }))
    stubs.$registry.registerMessageAction({ id: 'reply', layer: 'compose', label: 'x.reply', icon: 'reply', run: () => {} })
    await flushPromises()
    const bar = w.find('.reader-toolbar')
    const sizes = [...bar.findAllComponents(kitStubs.BmButton), ...bar.findAllComponents(kitStubs.BmSelect)]
      .map(c => c.props('size') ?? c.attributes('size') ?? 'md')
    expect(sizes.length).toBeGreaterThan(8)
    expect(new Set(sizes)).toEqual(new Set(['md']))
  })

  it('switches between HTML and plain text', async () => {
    const w = setup(msg({ show: 'html', html: '<p>Rich</p>', text: 'Plain' }))
    await flushPromises()
    const tabs = w.findComponent(kitStubs.BmTabs)
    expect(tabs.props('modelValue')).toBe('html')
    tabs.vm.$emit('update:modelValue', 'text')
    await flushPromises()
    expect(w.find('iframe').exists()).toBe(false)
    expect(w.find('.text').text()).toBe('Plain')
  })

  it('shows image attachments below the body', async () => {
    const w = setup(msg({ parts: [{ part: '2', filename: 'pic.png', contentType: 'image/png', size: 70, inline: true, contentId: null }] }))
    await flushPromises()
    expect(w.find('.images img').attributes('src')).toContain('part=2')
  })

  it('shows priority, the charset notice and the Mailing List row, but no Reply-To', async () => {
    const w = setup(msg({
      priority: 'high', charsetNotice: 'Unknown charset.',
      replyTo: [{ name: 'Elsewhere', address: 'elsewhere@example.com' }],
      list: { ...noList, id: 'FSB <fsb.example.org>', post: 'mailto:fsb@example.org', unsubscribe: 'https://example.org/u', archive: 'https://example.org/arch', help: 'mailto:fsb-request@example.org?subject=help' }
    }))
    await flushPromises()
    expect(w.find('dd.priority').text()).toBe('High')
    expect(w.find('.notice').text()).toBe('Unknown charset.')
    expect(w.text()).not.toContain('elsewhere@example.com')
    expect(w.find('dd.reply-to').exists()).toBe(false)
    const dts = w.findAll('dt').map(d => d.text())
    expect(dts).toContain('Mailing List:')
    expect(w.find('dd.list').text()).toBe('List Archives | Post to List | Reply to List | Unsubscribe')
    const link = w.find('a[data-list="unsubscribe"]')
    expect(link.attributes()).toMatchObject({ href: 'https://example.org/u', target: '_blank', rel: 'noopener noreferrer' })
    expect(link.attributes('title')).toBe('Stop getting mail from this list.')
    expect(w.find('a[data-list="archive"]').attributes('href')).toBe('https://example.org/arch')
    await w.find('a[data-list="post"]').trigger('click')
    expect(router.pushed).toEqual(['/compose?mode=new&to=fsb%40example.org'])
    await w.find('a[data-list="reply"]').trigger('click')
    expect(router.pushed[1]).toBe('/compose?mode=reply&folder=INBOX&uid=5&to=fsb%40example.org')
  })

  it('labels the header rows as SquirrelMail does: Subject first, each with a colon', async () => {
    const w = setup(msg({ cc: [{ name: '', address: 'cc@example.com' }] }))
    await flushPromises()
    const header = w.find('.reader-header')
    expect(header.findAll('dt').map(d => d.text())).toEqual(['Subject:', 'From:', 'To:', 'Cc:', 'Date:'])
    expect(header.find('dd.subject-row .subject').text()).toBe('Hello')
  })

  it("shows the date in the chosen format, and the sender's time when their zone differs", async () => {
    // 2026-11-17 23:45 UTC; the user is in Los Angeles (UTC-8), the sender in Tokyo (UTC+9).
    const w = setup(msg({ date: '2026-11-17T23:45:00.000Z', dateOffset: 540 }))
    await flushPromises()
    await stubs.$prefs.set('display', { ...stubs.$prefs.get('display'), timezone: 'America/Los_Angeles', dateFormat: 'ymd', hour24: true })
    await flushPromises()
    expect(w.find('dd.date').text()).toBe("2026-11-17 15:45Sender's time: 2026-11-18 08:45 UTC+9")
    expect(w.find('dd.date .sender-time').text()).toBe("Sender's time: 2026-11-18 08:45 UTC+9")
    await stubs.$prefs.set('display', { ...stubs.$prefs.get('display'), dateFormat: 'mdy', hour24: false })
    await flushPromises()
    expect(w.find('dd.date .sender-time').text()).toBe("Sender's time: 11/18/2026 8:45 AM UTC+9")
    expect(w.find('dd.date').text()).toMatch(/^11\/17\/2026 3:45 PM/)
  })

  it("leaves out the sender's time when it is the user's, or unknown", async () => {
    for (const dateOffset of [-480, null]) {
      const w = setup(msg({ date: '2026-11-17T23:45:00.000Z', dateOffset }))
      await flushPromises()
      await stubs.$prefs.set('display', { ...stubs.$prefs.get('display'), timezone: 'America/Los_Angeles', dateFormat: 'ymd', hour24: true })
      await flushPromises()
      expect(w.find('dd.date').text(), String(dateOffset)).toBe('2026-11-17 15:45')
      expect(w.find('.sender-time').exists()).toBe(false)
    }
  })

  it('shows only the list links the headers give', async () => {
    const w = setup(msg({ list: { ...noList, unsubscribe: 'mailto:u@l.example?subject=unsubscribe' } }))
    await flushPromises()
    expect(w.find('dd.list').text()).toBe('Unsubscribe')
    await w.find('a[data-list="unsubscribe"]').trigger('click')
    expect(router.pushed).toEqual(['/compose?mode=new&to=u%40l.example&subject=unsubscribe'])
  })

  it('offers Edit draft in Drafts and hides reply and forward there', async () => {
    const drafts = { path: 'INBOX.Drafts', name: 'Drafts', parent: 'INBOX', level: 1, role: 'drafts', total: 1, unseen: 0, subscribed: true, noSelect: false }
    const w = setup()
    for (const [id, order] of [['reply', 10], ['reply-all', 20], ['forward', 30], ['forward-attachment', 40], ['other', 50]]) {
      stubs.$registry.registerMessageAction({ id, layer: 'compose', label: `x.${id}`, icon: 'reply', run: () => {}, order })
    }
    await flushPromises()
    // Not a draft: no Edit draft, every action shows.
    expect(button(w, 'edit-draft').exists()).toBe(false)
    expect(button(w, 'reply').exists()).toBe(true)

    await w.setProps({ folder: 'INBOX.Drafts', folders: [...FOLDERS, drafts] })
    await flushPromises()
    const edit = btnC(w, 'edit-draft')
    expect(edit.props('label')).toBe('Edit draft')
    expect(edit.props('icon')).toBe('compose')
    expect(edit.props('title')).toBe('Continue editing this draft.')
    for (const id of ['reply', 'reply-all', 'forward', 'forward-attachment']) expect(button(w, id).exists(), id).toBe(false)
    expect(button(w, 'other').exists()).toBe(true)
    edit.vm.$emit('click')
    expect(router.pushed.at(-1)).toBe('/compose?mode=draft&folder=INBOX.Drafts&uid=5')
  })

  it('shows and runs registered message actions', async () => {
    let ran = null
    const w = setup()
    stubs.$registry.registerMessageAction({ id: 'reply', layer: 'compose', label: 'compose.reply', icon: 'reply', run: ctx => { ran = ctx }, order: 10 })
    stubs.$registry.registerMessageAction({ id: 'hidden', layer: 'compose', label: 'x', icon: 'reply', run: () => {}, visible: () => false })
    await flushPromises()
    const btns = w.findAllComponents(kitStubs.BmButton).filter(c => ['reply', 'hidden'].includes(c.attributes('data-action')))
    expect(btns.map(b => b.attributes('data-action'))).toEqual(['reply'])
    btns[0].vm.$emit('click')
    await flushPromises()
    expect(ran).toMatchObject({ folder: 'INBOX', uid: 5 })
    expect(ran.message.subject).toBe('Hello')
  })

  it('loads the source when View source opens', async () => {
    const w = setup()
    await flushPromises()
    await click(w, 'source')
    const dialog = w.findComponent(ReaderSourceDialog)
    expect(dialog.props('open')).toBe(true)
    expect(dialog.find('pre').text()).toContain('From: ann@example.com')
  })

  it('opens the print view in a new tab', async () => {
    const w = setup()
    await flushPromises()
    let opened
    const orig = window.open
    window.open = (...a) => { opened = a }
    await click(w, 'print')
    window.open = orig
    expect(opened[0]).toBe('/boomail/message/print?folder=INBOX&uid=5&mode=text')
    expect(opened[2]).toBe('noopener')
  })

  it('reloads when the uid changes', async () => {
    const w = setup()
    await flushPromises()
    message = msg({ uid: 6, subject: 'Second' })
    await w.setProps({ uid: 6 })
    await flushPromises()
    expect(w.find('.subject').text()).toBe('Second')
  })
})

describe('ReaderBody', () => {
  it('turns a mailto: click in the HTML into compose', async () => {
    const w = mount(ReaderBody, {
      props: { html: true, text: null, mode: 'html', cleaned: { doc: '<p><a href="mailto:a@b.example">m</a></p>', remoteImages: 0 } },
      global: { mocks: createPluginStubs({ reactive }).globals, stubs: kitStubs },
      attachTo: document.body
    })
    const frame = w.find('iframe').element
    const doc = document.implementation.createHTMLDocument('x')
    doc.body.innerHTML = '<p><a href="mailto:a@b.example">m</a></p>'
    Object.defineProperty(frame, 'contentDocument', { value: doc })
    await w.find('iframe').trigger('load')
    doc.querySelector('a').click()
    expect(w.emitted('compose')[0]).toEqual([{ to: 'a@b.example' }])
    expect(w.emitted('ready')).toHaveLength(1)
    w.unmount()
  })
})

describe('print page', () => {
  it('loads the message and prints', async () => {
    const s = createPluginStubs({ reactive, api: { 'mail.get': () => msg({ show: 'html', html: '<img src="https://t.example/p.gif">' }) } })
    let printed = 0
    const orig = window.print
    window.print = () => { printed++ }
    const w = mount(PrintPage, {
      global: { mocks: { ...s.globals, $route: { query: { folder: 'INBOX', uid: '5', images: '1' } } }, stubs: kitStubs }
    })
    await flushPromises()
    await w.find('iframe').trigger('load') // happy-dom does not load srcdoc frames
    await new Promise(r => setTimeout(r, 350))
    window.print = orig
    expect(w.find('.subject').text()).toBe('Hello')
    expect(printed).toBe(1)
    expect(pageMeta).toContainEqual({ layout: 'bare' })
    // images=1 in the URL does not load remote images.
    expect(w.find('iframe').attributes('srcdoc')).not.toContain('t.example')
    expect(w.find('[data-action="show-images"]').exists()).toBe(true)
  })
})

describe('mailto links', () => {
  it('keeps the subject and body for compose', async () => {
    const { mailto, listActions } = await import('../../lib/reader/format.js')
    expect(mailto('mailto:a@b.example?subject=unsubscribe%20me&body=Hi+there')).toEqual({ to: 'a@b.example', subject: 'unsubscribe me', body: 'Hi there' })
    expect(mailto('mailto:a@b.example?subject=x%0D%0ABcc:%20c@d')).toEqual({ to: 'a@b.example', subject: 'x Bcc: c@d' })
    expect(mailto('mailto:not-an-address')).toBe(null)
    expect(mailto('https://x')).toBe(null)
    expect(listActions({ ...noList, unsubscribe: 'mailto:u@l.example?subject=unsubscribe' })[0].compose)
      .toEqual({ mode: 'new', to: 'u@l.example', subject: 'unsubscribe' })
  })
})
