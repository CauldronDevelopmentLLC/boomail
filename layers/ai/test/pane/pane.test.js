// @vitest-environment happy-dom
// The chat pane with the plugin stubs replaying recorded streams.

import { describe, it, expect, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import AiPane from '../../components/pane/AiPane.vue'
import { chat } from '../../stores/chat.js'
import { apiError } from '#shared/plugins.js'
import { pluginStubs, mountWith, events, chatCalls, message } from './helpers.js'

let stubs

async function open(api = {}, { prefs, before } = {}) {
  stubs = pluginStubs({ api, prefs })
  if (before) before(stubs)
  const w = mountWith(AiPane, { stubs, attachTo: document.body })
  await flushPromises()
  return w
}

async function type(w, text, opts = {}) {
  const ta = w.find('textarea')
  await ta.setValue(text)
  await ta.trigger('keydown', { key: 'Enter', ...opts })
  await flushPromises()
}

const btn = (w, action) => w.find(`[data-action="${action}"]`)
const click = async (w, action) => {
  const c = w.findAllComponents({ name: 'BmButton' }).find(b => b.attributes('data-action') === action)
  if (!c) throw new Error(`No button ${action}`)
  c.vm.$emit('click')
  await flushPromises()
}
// A context chip's bare x.
const dropChip = async (w, action) => {
  const c = w.findAllComponents({ name: 'BmChip' }).find(b => b.attributes('data-action') === action)
  if (!c) throw new Error(`No chip ${action}`)
  c.vm.$emit('remove')
  await flushPromises()
}

beforeEach(() => {
  chat.reset()
  document.body.innerHTML = ''
})

describe('AiPane', () => {
  it('shows the hint with example questions for the view, as text', async () => {
    const w = await open({}, { before: s => s.$pageContext.set('mail:reader', { view: 'message', message: { folder: 'INBOX', uid: 1 } }) })
    const hint = w.find('[data-part="hint"]')
    expect(hint.text()).toContain('Ask the assistant')
    expect(hint.text()).toContain('Is this genuine?')
    expect(hint.findAll('[data-widget="bm-button"]')).toHaveLength(0)
  })

  it('header: model and effort pickers, New chat, Collapse, the meter and Compact', async () => {
    const w = await open()
    const model = w.find('[data-control="model"]')
    expect(model.findAll('[data-option]').map(o => o.text())).toEqual(['Fast', 'Balanced'])
    expect(model.attributes('data-value')).toBe('openai/gpt-6.2-sol')
    expect(w.find('[data-control="effort"]').attributes('data-value')).toBe('medium')
    for (const a of ['new-chat', 'collapse', 'compact']) expect(btn(w, a).attributes('data-icon')).toBeTruthy()
    expect(btn(w, 'compact').attributes('data-disabled')).toBe('')
    // The aside contract: the pane emits collapse and core hides it.
    await click(w, 'collapse')
    expect(w.emitted('collapse')).toHaveLength(1)
    expect(AiPane.emits).toContain('collapse')
  })

  it('Enter sends with the page context, Shift+Enter does not', async () => {
    const w = await open({ 'ai.chat': () => events('answer-citations') }, {
      before: s => s.$pageContext.set('mail:list', { view: 'list', folder: 'INBOX', selection: [{ folder: 'INBOX', uid: 1 }, { folder: 'INBOX', uid: 6 }] })
    })
    await type(w, 'What did Northwind bill me?', { shiftKey: true })
    expect(chatCalls(stubs)).toHaveLength(0)
    await type(w, 'What did Northwind bill me?')
    const [call] = chatCalls(stubs)
    expect(call.args[0]).toMatchObject({ action: 'send', text: 'What did Northwind bill me?', model: 'openai/gpt-6.2-sol', effort: 'medium' })
    expect(call.args[0].context).toMatchObject({ view: 'list', folder: 'INBOX', selection: [{ uid: 1 }, { uid: 6 }] })
    expect(w.find('textarea').element.value).toBe('')
  })

  it('renders the answer with Markdown and citation chips with sender and date that open the reader', async () => {
    const w = await open({ 'ai.chat': () => events('answer-citations') })
    await type(w, 'What did Northwind bill me?')
    await flushPromises()
    const md = w.find('[data-widget="bm-markdown"]')
    expect(md.text()).toContain('**80.00 EUR**')
    const chips = md.findAll('a.ai-citation')
    expect(chips).toHaveLength(2)
    expect(chips[0].attributes('href')).toBe('/message?folder=INBOX&uid=1')
    expect(chips[0].text()).toContain('Northwind Billing')
    expect(chips[0].text()).toMatch(/16 Nov|Nov 16/)
    expect(chips[0].attributes('title')).toContain('Northwind Billing')
    expect(chips[1].text()).toContain('Northwind Supplies')
    expect(w.emitted('collapse')).toBeUndefined()
  })

  it('a [[ref]] the agent never read is an unverified muted chip: no link, no lookup', async () => {
    const stream = events('answer-citations').map(e => (e.event === 'text' && e.data.delta.includes('[[INBOX/1762000001/6]]')
      ? { ...e, data: { delta: e.data.delta + ' See [[INBOX/1762000001/3]].' } }
      : e))
    const w = await open({ 'ai.chat': () => stream })
    await type(w, 'Hi')
    const chip = w.find('[data-ref="INBOX/1762000001/3"]')
    expect(chip.element.tagName).toBe('SPAN')
    expect(chip.attributes('data-state')).toBe('unverified')
    expect(chip.text()).toBe('Unverified')
    expect(chip.attributes('title')).toContain('did not read INBOX/1762000001/3')
    expect(chip.attributes('href')).toBeUndefined()
    expect(chatCalls(stubs, 'mail.get').map(c => c.args[0].uid).sort()).toEqual([1, 6])
  })

  it('citations wait for done while the turn runs', async () => {
    let finish
    const w = await open({
      'ai.chat': (body, { emit }) => new Promise(resolve => {
        emit('text', { delta: 'See [[INBOX/1762000001/1]].' })
        finish = () => { emit('done', { model: 'meta/muse-ember', effort: 'medium', promptTokens: 1, completionTokens: 1, cost: 0, toolCalls: 1, refs: ['INBOX/1762000001/1'] }); resolve() }
      })
    })
    await type(w, 'Hi')
    expect(w.find('[data-ref="INBOX/1762000001/1"]').attributes('data-state')).toBe('pending')
    expect(chatCalls(stubs, 'mail.get')).toHaveLength(0)
    finish()
    await flushPromises()
    const chip = w.find('[data-widget="bm-markdown"] [data-ref="INBOX/1762000001/1"]')
    expect(chip.attributes('data-state')).toBe('ok')
    expect(chip.attributes('href')).toBe('/message?folder=INBOX&uid=1')
  })

  it('a chip whose folder uidValidity changed shows as gone and does not open', async () => {
    const router = { pushed: [], push(p) { this.pushed.push(p) }, resolve: p => ({ href: p }) }
    stubs = pluginStubs({ api: { 'ai.chat': () => events('answer-citations'), 'mail.get': q => ({ ...message(q), uidValidity: q.uid === 6 ? 99 : 1762000001 }) } })
    const w = mountWith(AiPane, { stubs, router })
    await flushPromises()
    await type(w, 'Hi')
    const gone = w.find('[data-widget="bm-markdown"] [data-ref="INBOX/1762000001/6"]')
    expect(gone.attributes('data-state')).toBe('gone')
    expect(gone.element.tagName).toBe('SPAN')
    expect(gone.text()).toBe('Message gone')
    const ok = w.find('[data-widget="bm-markdown"] [data-ref="INBOX/1762000001/1"]')
    await ok.trigger('click')
    await flushPromises()
    expect(router.pushed).toEqual(['/message?folder=INBOX&uid=1'])
  })

  it('a chip that could not be looked up checks again on click before it opens', async () => {
    const router = { pushed: [], push(p) { this.pushed.push(p) }, resolve: p => ({ href: p }) }
    let fail = true
    stubs = pluginStubs({ api: { 'ai.chat': () => events('answer-citations'), 'mail.get': q => { if (fail) throw apiError('INTERNAL', 'down'); return { ...message(q), uidValidity: q.uid === 6 ? 99 : 1762000001 } } } })
    const w = mountWith(AiPane, { stubs, router })
    await flushPromises()
    await type(w, 'Hi')
    const chip = () => w.find('[data-widget="bm-markdown"] [data-ref="INBOX/1762000001/6"]')
    expect(chip().attributes('data-state')).toBe('unchecked')
    expect(chip().attributes('href')).toBeUndefined()
    fail = false
    await chip().trigger('click')
    await flushPromises()
    expect(router.pushed).toEqual([])
    expect(chip().attributes('data-state')).toBe('gone')
  })

  it('shows tool steps, the usage line and Details', async () => {
    const w = await open({ 'ai.chat': () => events('answer-citations') })
    await type(w, 'What did Northwind bill me?')
    const tools = w.findAll('[data-kind="tool"]')
    expect(tools.map(t => t.text())).toEqual(['Searched INBOX: 2 matches', 'Read "Invoice 2026-117"'])
    const usage = btn(w, 'usage')
    expect(usage.attributes('data-label')).toBe('8,600 in · 95 out · $0.0009')
    expect(w.find('[data-part="details"]').exists()).toBe(false)
    await click(w, 'usage')
    const d = w.find('[data-part="details"]')
    expect(d.text()).toContain('meta/muse-ember')
    expect(d.text()).toContain('Medium effort')
    expect(d.text()).toContain('8,600 in, 95 out')
    expect(d.findAll('a.ai-citation')).toHaveLength(2)
  })

  it('context meter: percent, tooltip with tokens and auto-compact, warning tone at 80%', async () => {
    const w = await open({ 'ai.chat': () => events('answer-citations') })
    expect(w.find('[data-part="meter"]').text()).toContain('0% of context')
    await type(w, 'Hi')
    expect(w.find('[data-part="meter"]').text()).toContain('0.3% of context')
    const tip = w.find('[data-widget="bm-tooltip"]').attributes('data-text')
    expect(tip).toBe('3,300 of 1,000,000 tokens used. Auto-compact is on: older messages are summarized at 80%.')
    expect(w.find('[data-widget="bm-progress"]').attributes('data-tone')).toBe('normal')
    chat.context = { used: 820000, limit: 1000000, percent: 82 }
    await flushPromises()
    expect(w.find('[data-widget="bm-progress"]').attributes('data-tone')).toBe('warning')
    expect(w.find('[data-widget="bm-progress"]').attributes('data-value')).toBe('82')
  })

  it('tooltip says when auto-compact is off', async () => {
    const w = await open({ 'ai.chat': () => events('answer-citations') }, { before: s => s.$prefs.set('ai', { enabled: true, model: '', effort: 'medium', autoCompact: false }) })
    await type(w, 'Hi')
    expect(w.find('[data-widget="bm-tooltip"]').attributes('data-text')).toContain('Auto-compact is off.')
  })

  it('Compact and the Compacted lines', async () => {
    const w = await open({
      'ai.chat': () => events('compacted'),
      'ai.compact': () => ({ before: 50000, after: 10000, saved: 40000, context: { used: 10000, limit: 1000000, percent: 1 } })
    })
    await type(w, 'And the second invoice?')
    expect(w.find('[data-kind="compacted"]').text()).toBe('Compacted automatically: 779,000 tokens saved.')
    await click(w, 'compact')
    expect(chatCalls(stubs, 'ai.compact')).toHaveLength(1)
    expect(w.findAll('[data-kind="compacted"]').at(-1).text()).toBe('Compacted: 40,000 tokens saved.')
  })

  it('pause: Continue and Stop', async () => {
    const w = await open({ 'ai.chat': body => events(body.action === 'continue' ? 'pause-continue' : 'pause') })
    await type(w, 'List my folders')
    expect(w.find('[data-kind="pause"]').text()).toContain('Paused after 50 tool calls.')
    await click(w, 'continue')
    expect(chatCalls(stubs)[1].args[0].action).toBe('continue')
    expect(btn(w, 'continue').exists()).toBe(false)
    expect(w.text()).toContain('Sorry, I repeated myself.')

    await type(w, 'Again')
    await click(w, 'pause-stop')
    expect(chatCalls(stubs, 'ai.stop')).toHaveLength(1)
    expect(w.findAll('[data-kind="stopped"]').at(-1).text()).toBe('Stopped.')
  })

  it('Stopped shows the reason', async () => {
    const w = await open({ 'ai.chat': () => events('stopped-signout') })
    await type(w, 'Summarize this folder')
    expect(w.find('[data-kind="stopped"]').text()).toBe('Stopped: you signed out.')
  })

  it('an error shows its text', async () => {
    const w = await open({ 'ai.chat': () => events('error') })
    await type(w, 'Hello')
    expect(w.find('[data-kind="error"]').text()).toBe('Error: Out of OpenRouter credit.')
  })

  it('a memory write shows "Memory updated"', async () => {
    const w = await open({ 'ai.chat': () => events('memory-update') })
    await type(w, 'Remember that I sign off with Cheers')
    expect(w.find('[data-kind="memory"]').text()).toBe('Memory updated: Writing style')
  })

  it('a contact memory write names the address', async () => {
    const stream = events('memory-update').map(e => (e.event === 'memory' ? { ...e, data: { ...e.data, scope: 'address', key: 'ann@example.com' } } : e))
    const w = await open({ 'ai.chat': () => stream })
    await type(w, 'Remember')
    expect(w.find('[data-kind="memory"]').text()).toBe('Memory updated: ann@example.com · Writing style')
  })

  it('a step for a tool that does not exist says so', async () => {
    const w = await open({
      'ai.chat': () => [
        { event: 'tool', data: { id: 'call_1', name: 'unknown', status: 'error', summary: '' } },
        { event: 'text', data: { delta: 'Sorry.' } },
        { event: 'done', data: { model: 'meta/muse-ember', effort: 'medium', promptTokens: 1, completionTokens: 1, cost: null, toolCalls: 1, refs: [] } }
      ]
    })
    await type(w, 'Hi')
    const t = w.find('[data-kind="tool"]')
    expect(t.text()).toBe('The assistant asked for a tool that does not exist.')
    expect(t.find('[data-status="error"]').exists()).toBe(true)
    expect(btn(w, 'usage').attributes('data-label')).toBe('1 in · 1 out')
  })

  it('a failed tool step shows as failed', async () => {
    const w = await open({ 'ai.chat': () => events('tool-error') })
    await type(w, 'Read the first message')
    const t = w.find('[data-kind="tool"]')
    expect(t.find('[data-status="error"]').exists()).toBe(true)
    expect(t.find('[data-widget="bm-icon"]').attributes('data-name')).toBe('error')
  })

  it('Esc stops a running turn (closes the request); Stop shows while it runs', async () => {
    let started
    const w = await open({
      'ai.chat': (body, { emit, signal }) => new Promise((resolve, reject) => {
        emit('text', { delta: 'Let me think' })
        started = true
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    })
    await type(w, 'Think about this slowly')
    expect(started).toBe(true)
    expect(btn(w, 'stop').exists()).toBe(true)
    expect(btn(w, 'send').exists()).toBe(false)
    await w.find('section').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(w.find('[data-kind="stopped"]').text()).toBe('Stopped: the request was closed.')
    expect(btn(w, 'send').exists()).toBe(true)
  })

  it('context chips: this message, N selected, this folder, this draft; a removed chip is not sent', async () => {
    const w = await open({ 'ai.chat': () => events('answer-citations') }, {
      before: s => {
        s.$pageContext.set('mail:list', { view: 'list', folder: 'INBOX', selection: [{ folder: 'INBOX', uid: 1 }, { folder: 'INBOX', uid: 6 }] })
        s.$pageContext.set('mail:reader', { view: 'message', message: { folder: 'INBOX', uid: 1 } })
        s.$pageContext.set('compose', { view: 'compose', draft: { subject: 'Hi', body: 'x' } })
      }
    })
    const chips = w.find('[data-part="chips"]')
    expect(chips.findAllComponents({ name: 'BmChip' }).map(c => c.props('label'))).toEqual(['This draft', 'This message', '2 selected', 'This folder: INBOX'])
    await dropChip(w, 'drop-selection')
    await dropChip(w, 'drop-draft')
    expect(w.find('[data-part="chips"]').findAll('li').map(c => c.attributes('data-chip'))).toEqual(['message', 'folder'])
    await type(w, 'Hi')
    const ctx = chatCalls(stubs)[0].args[0].context
    expect(ctx.selection).toEqual([])
    expect(ctx.draft).toBe(null)
    expect(ctx.message).toMatchObject({ folder: 'INBOX', uid: 1 })
    expect(ctx.folder).toBe('INBOX')
  })

  it('a removed chip comes back when the page shows something else', async () => {
    const w = await open({}, { before: s => s.$pageContext.set('mail:list', { view: 'list', folder: 'INBOX' }) })
    await dropChip(w, 'drop-folder')
    expect(w.find('[data-part="chips"]').exists()).toBe(false)
    stubs.$pageContext.set('mail:list', { folder: 'Receipts' })
    await flushPromises()
    expect(w.find('[data-part="chips"]').text()).toContain('This folder: Receipts')
  })

  it('New chat empties the pane and keeps the old chat saved', async () => {
    const w = await open({ 'ai.chat': () => events('answer-citations') })
    await type(w, 'Hi')
    expect(w.find('[data-part="title"]').text()).toBe('Northwind invoices due')
    await click(w, 'new-chat')
    expect(chatCalls(stubs, 'ai.remove')).toEqual([])
    expect(w.find('[data-part="hint"]').exists()).toBe(true)
    expect(w.find('[data-part="title"]').exists()).toBe(false)
  })

  it('a tool step opens to show its query and result as text', async () => {
    const w = await open({
      'ai.chat': () => events('answer-citations'),
      'ai.getStep': p => ({ id: p.step, name: 'search', args: '{\n  "folder": "*",\n  "text": "<b>invoice</b>"\n}', result: '{\n  "total": 14\n}', state: 'ok' })
    })
    await type(w, 'Hi')
    const step = w.findAll('.ai-item--tool')[0]
    expect(step.find('[data-part="step-details"]').exists()).toBe(false)
    const more = step.findAllComponents({ name: 'BmButton' }).find(b => b.attributes('data-action') === 'step-details')
    expect(more.attributes('data-icon')).toBe('expand')
    more.vm.$emit('click')
    await flushPromises()
    const d = w.findAll('.ai-item--tool')[0].find('[data-part="step-details"]')
    expect(d.find('[data-part="step-args"]').text()).toContain('"text": "<b>invoice</b>"')
    expect(d.find('[data-part="step-args"]').element.innerHTML).toContain('&lt;b&gt;')
    expect(d.find('[data-part="step-result"]').text()).toContain('"total": 14')
    expect(d.text()).toContain('Query')
    more.vm.$emit('click')
    await flushPromises()
    expect(w.findAll('.ai-item--tool')[0].find('[data-part="step-details"]').exists()).toBe(false)
  })

  it('a removed result says so and keeps the query', async () => {
    const w = await open({
      'ai.chat': () => events('answer-citations'),
      'ai.getStep': p => ({ id: p.step, name: 'read_message', args: '{}', result: null, state: 'removed' })
    })
    await type(w, 'Hi')
    await chat.toggleStep(chat.items.find(i => i.kind === 'tool'))
    await flushPromises()
    const d = w.find('[data-part="step-details"]')
    expect(d.attributes('data-state')).toBe('removed')
    expect(d.text()).toContain('Compaction removed this result')
    expect(d.find('[data-part="step-result"]').exists()).toBe(false)
  })

  describe('History', () => {
    const summary = (id, title, extra = {}) => ({ id, title, titleAuto: true, createdAt: '2026-11-20T09:00:00.000Z', updatedAt: '2026-11-20T09:05:00.000Z', turns: 1, model: 'meta/muse-ember', size: 100, ...extra })
    const api = (over = {}) => ({
      'ai.chats': q => ({ chats: q?.q ? [summary('c1', 'Northwind invoices due', { snippet: '…Northwind billed you twice…' })] : [summary('c2', 'Trip to Tbilisi'), summary('c1', 'Northwind invoices due')] }),
      'ai.getChat': p => ({ chat: summary(p.id, 'Northwind invoices due'), effort: 'medium', log: [{ e: 'user', d: { text: 'What did Northwind bill me?' } }, ...events('answer-citations').filter(e => e.event !== 'title').map(e => ({ e: e.event, d: e.data }))], paused: false, jobs: [] }),
      'ai.removeChats': () => ({ removed: 2 }),
      ...over
    })

    it('swaps the chat for the saved chats list, without the input; Esc goes back', async () => {
      const w = await open(api())
      await click(w, 'history')
      expect(w.find('[data-part="history"]').exists()).toBe(true)
      expect(w.find('textarea').exists()).toBe(false)
      expect(w.findAll('[data-chat]').map(r => r.attributes('data-chat'))).toEqual(['c2', 'c1'])
      expect(w.find('[data-chat="c2"]').text()).toContain('Trip to Tbilisi')
      await w.find('section.ai-pane').trigger('keydown', { key: 'Escape' })
      await flushPromises()
      expect(w.find('[data-part="history"]').exists()).toBe(false)
      expect(w.find('textarea').exists()).toBe(true)
    })

    it('searches on Enter and shows the snippet; an empty result says so', async () => {
      const w = await open(api())
      await click(w, 'history')
      const input = w.findAllComponents({ name: 'BmInput' }).find(c => c.attributes('data-control') === 'history-search')
      input.vm.$emit('update:modelValue', 'northwind')
      input.vm.$emit('enter')
      await flushPromises()
      expect(chatCalls(stubs, 'ai.chats').at(-1).args[0]).toEqual({ q: 'northwind' })
      expect(w.findAll('[data-chat]')).toHaveLength(1)
      expect(w.find('[data-chat="c1"]').text()).toContain('Northwind billed you twice')
      stubs.$api.ai.chats = async () => ({ chats: [] })
      await chat.loadHistory('nothing')
      await flushPromises()
      expect(w.findComponent({ name: 'BmEmptyState' }).attributes('data-title')).toBe('No chat matches')
    })

    it('Open shows the saved chat with its title', async () => {
      const w = await open(api())
      await click(w, 'history')
      const row = w.find('[data-chat="c1"]')
      const openBtn = row.findAllComponents({ name: 'BmButton' }).find(b => b.attributes('data-action') === 'open-chat')
      openBtn.vm.$emit('click')
      await flushPromises()
      expect(chatCalls(stubs, 'ai.getChat')[0].args[0]).toEqual({ id: 'c1' })
      expect(w.find('[data-part="history"]').exists()).toBe(false)
      expect(w.find('[data-part="title"]').text()).toBe('Northwind invoices due')
      expect(w.findAll('.ai-item--user').map(i => i.text())).toEqual(['YouWhat did Northwind bill me?'])
      expect(chat.chatId).toBe('c1')
    })

    it('Delete and Delete all ask first', async () => {
      const w = await open(api())
      await click(w, 'history')
      const hist = w.findComponent({ name: 'AiPaneHistory' })
      const del = w.find('[data-chat="c2"]').findAllComponents({ name: 'BmButton' }).find(b => b.attributes('data-action') === 'delete-chat')
      del.vm.$emit('click')
      await flushPromises()
      expect(chatCalls(stubs, 'ai.remove')).toEqual([])
      expect(w.findAllComponents({ name: 'BmDialog' }).filter(d => d.props('open'))).toHaveLength(1)
      await hist.vm.removeOne()
      await flushPromises()
      expect(chatCalls(stubs, 'ai.remove')[0].args[0]).toEqual({ id: 'c2' })
      expect(w.findAll('[data-chat]').map(r => r.attributes('data-chat'))).toEqual(['c1'])
      await click(w, 'delete-all')
      expect(chatCalls(stubs, 'ai.removeChats')).toEqual([])
      await hist.vm.removeAll()
      await flushPromises()
      expect(chatCalls(stubs, 'ai.removeChats')).toHaveLength(1)
      expect(w.findComponent({ name: 'BmEmptyState' }).attributes('data-title')).toBe('No saved chats yet')
    })

    it('a failed delete shows a toast and keeps the row', async () => {
      const w = await open(api({ 'ai.remove': () => { throw apiError('INTERNAL', 'Cannot save your AI settings.') } }))
      await click(w, 'history')
      const hist = w.findComponent({ name: 'AiPaneHistory' })
      hist.vm.deleting = { id: 'c2', title: 'Trip to Tbilisi' }
      await hist.vm.removeOne()
      await flushPromises()
      expect(stubs.toasts.at(-1)).toMatchObject({ kind: 'error' })
      expect(w.findAll('[data-chat]')).toHaveLength(2)
    })
  })

  it('shows the text in another language', async () => {
    const w = await open()
    stubs.$t.locale = 'de'
    await flushPromises()
    expect(w.find('[data-part="hint"]').text()).toContain('Fragen Sie den Assistenten')
    expect(btn(w, 'send').attributes('data-label')).toBe('Senden')
  })
})
