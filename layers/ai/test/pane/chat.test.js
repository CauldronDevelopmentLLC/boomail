// The chat store against the plugin stubs replaying recorded streams.

import { describe, it, expect } from 'vitest'
import { apiError } from '#shared/plugins.js'
import { emptyContext } from '#shared/page-context.js'
import { createChat, chat as shared } from '../../stores/chat.js'
import { clearStores } from '#layers/core/stores/reset.js'
import { pluginStubs, events, chatCalls, MODELS, message } from './helpers.js'

function setup(api = {}) {
  const stubs = pluginStubs({ api })
  const chat = createChat()
  chat.attach({ api: stubs.$api })
  return { chat, stubs }
}

// A stream that waits until the request is aborted or released.
function hanging(first = []) {
  let release
  const done = new Promise(r => { release = r })
  const impl = async (body, { emit, signal }) => {
    for (const e of first) emit(e.event, e.data)
    await new Promise((resolve, reject) => {
      done.then(resolve)
      signal?.addEventListener('abort', () => reject(new DOMException('The request was aborted.', 'AbortError')))
    })
  }
  return { impl, release: (fn) => release(fn) }
}

describe('chat store', () => {
  it('sends a message with the context, model and effort, and plays the stream', async () => {
    const { chat, stubs } = setup({ 'ai.chat': () => events('answer-citations') })
    await chat.loadModels({ model: 'meta/muse-ember', effort: 'high' })
    expect(chat.model).toBe('meta/muse-ember')
    expect(chat.effort).toBe('high')
    expect(chat.models.map(m => m.id)).toEqual(['meta/muse-ember', 'openai/gpt-6.2-sol'])
    const context = { ...emptyContext(), view: 'list', folder: 'INBOX' }
    await chat.send('  What did Northwind bill me?  ', context)
    const [call] = chatCalls(stubs)
    expect(call.args[0]).toMatchObject({ chatId: chat.chatId, action: 'send', text: 'What did Northwind bill me?', model: 'meta/muse-ember', effort: 'high', context: { folder: 'INBOX' } })
    expect(chat.items.map(i => i.kind)).toEqual(['user', 'tool', 'tool', 'answer', 'usage'])
    expect(chat.status).toBe('idle')
    expect(chat.context.percent).toBe(0.33)
  })

  it('takes the default model when the pref is gone, and leaves out effort for a model without one', async () => {
    const { chat } = setup()
    await chat.loadModels({ model: 'x/gone', effort: 'medium' })
    expect(chat.model).toBe('openai/gpt-6.2-sol')
    expect(chat.effort).toBe('medium')
  })

  it('works without a model list', async () => {
    const { chat, stubs } = setup({ 'ai.models': () => { throw apiError('AI_DISABLED') }, 'ai.chat': () => events('memory-update') })
    await chat.loadModels({})
    expect(chat.modelsLoaded).toBe(false)
    await chat.send('Remember', emptyContext())
    expect(chatCalls(stubs)[0].args[0].model).toBeUndefined()
    expect(chat.items.some(i => i.kind === 'memory')).toBe(true)
  })

  it('pause: Continue sends action continue on the same chat', async () => {
    const { chat, stubs } = setup({ 'ai.chat': body => events(body.action === 'continue' ? 'pause-continue' : 'pause') })
    await chat.send('List my folders', emptyContext())
    expect(chat.paused).toBe(true)
    await chat.resume()
    const calls = chatCalls(stubs)
    expect(calls[1].args[0]).toMatchObject({ chatId: chat.chatId, action: 'continue' })
    expect(calls[1].args[0].text).toBeUndefined()
    expect(chat.status).toBe('idle')
    expect(chat.items.at(-1)).toMatchObject({ kind: 'usage', toolCalls: 50 })
  })

  it('pause: Stop calls the stop route and shows Stopped', async () => {
    const { chat, stubs } = setup({ 'ai.chat': () => events('pause'), 'ai.stop': () => ({ stopped: 'paused' }) })
    await chat.send('List my folders', emptyContext())
    await chat.stop()
    expect(chatCalls(stubs, 'ai.stop')[0].args[0]).toEqual({ id: chat.chatId })
    expect(chat.status).toBe('stopped')
    expect(chat.items.at(-1)).toMatchObject({ kind: 'stopped', reason: 'user' })
  })

  it('Stop while running calls the stop route; the stream says stopped', async () => {
    const h = hanging([{ event: 'text', data: { delta: 'Let me think' } }])
    const { chat, stubs } = setup({ 'ai.chat': h.impl, 'ai.stop': () => { h.release(); return { stopped: 'running' } } })
    const p = chat.send('Think', emptyContext())
    await Promise.resolve()
    expect(chat.running).toBe(true)
    await chat.stop()
    await p
    expect(chatCalls(stubs, 'ai.stop')).toHaveLength(1)
    // The stub ends without a stopped event here; the recorded one is below.
    expect(chat.status).toBe('idle')
    const r = setup({ 'ai.chat': () => events('stopped-user') })
    await r.chat.send('Think', emptyContext())
    expect(r.chat.items.at(-1)).toMatchObject({ kind: 'stopped', reason: 'user' })
  })

  it('Esc aborts the request: Stopped (closed)', async () => {
    const h = hanging([{ event: 'tool', data: { id: 'call_1', name: 'list_messages', status: 'running', summary: 'Listing INBOX' } }])
    const { chat } = setup({ 'ai.chat': h.impl })
    const p = chat.send('Summarize', emptyContext())
    await Promise.resolve()
    expect(chat.abort()).toBe(true)
    await p
    expect(chat.status).toBe('stopped')
    expect(chat.items.at(-1)).toMatchObject({ kind: 'stopped', reason: 'closed' })
    expect(chat.abort()).toBe(false)
  })

  it('an error before the stream shows as an error line', async () => {
    const { chat } = setup({ 'ai.chat': () => { throw apiError('AI_TURN_RUNNING', 'A turn is running.') } })
    await chat.send('Hello', emptyContext())
    expect(chat.status).toBe('error')
    expect(chat.items.at(-1)).toMatchObject({ kind: 'error', code: 'AI_TURN_RUNNING' })
  })

  it('does not send while a turn runs or with empty text', async () => {
    const h = hanging()
    const { chat, stubs } = setup({ 'ai.chat': h.impl })
    expect(await chat.send('   ', emptyContext())).toBe(false)
    const p = chat.send('one', emptyContext())
    await Promise.resolve()
    expect(await chat.send('two', emptyContext())).toBe(false)
    h.release()
    await p
    expect(chatCalls(stubs)).toHaveLength(1)
  })

  it('New chat starts a new id and keeps the old chat saved', async () => {
    const { chat, stubs } = setup({ 'ai.chat': () => events('answer-citations') })
    await chat.send('Hi', emptyContext())
    expect(chat.title).toBe('Northwind invoices due')
    const old = chat.chatId
    await chat.newChat()
    expect(chatCalls(stubs, 'ai.remove')).toEqual([])
    expect(chatCalls(stubs, 'ai.stop')).toEqual([])
    expect(chat.chatId).not.toBe(old)
    expect(chat.items).toEqual([])
    expect(chat.context).toBe(null)
    expect(chat.title).toBe('')
  })

  it('New chat on a paused turn stops it on the server', async () => {
    const { chat, stubs } = setup({ 'ai.chat': () => events('pause') })
    await chat.send('List my folders', emptyContext())
    expect(chat.paused).toBe(true)
    const old = chat.chatId
    await chat.newChat()
    expect(chatCalls(stubs, 'ai.stop')[0].args[0]).toEqual({ id: old })
  })

  it('a title event after done does not end a newer request', async () => {
    const h = hanging()
    let n = 0
    const { chat } = setup({
      'ai.chat': async (body, opts) => {
        n++
        if (n === 1) {
          for (const e of events('answer-citations').filter(e => e.event !== 'title')) opts.emit(e.event, e.data)
          await new Promise(r => setTimeout(r, 30))
          opts.emit('title', { title: 'Late title' })
          return
        }
        return h.impl(body, opts)
      }
    })
    const first = chat.send('Hi', emptyContext())
    await new Promise(r => setTimeout(r, 5))
    expect(chat.status).toBe('idle')
    const second = chat.send('More', emptyContext())
    await first
    expect(chat.title).toBe('Late title')
    expect(chat.status).toBe('running')
    h.release()
    await second
  })

  it('History lists and searches the saved chats', async () => {
    const saved = q => ({ chats: [{ id: 'c1', title: 'Northwind invoices due', titleAuto: true, createdAt: '2026-11-20T09:00:00.000Z', updatedAt: '2026-11-20T09:05:00.000Z', turns: 2, model: 'meta/muse-ember', size: 900, ...(q ? { snippet: `…${q}…` } : {}) }] })
    const { chat, stubs } = setup({ 'ai.chats': q => saved(q?.q) })
    chat.showHistory()
    expect(chat.view).toBe('history')
    await new Promise(r => setTimeout(r, 0))
    expect(chat.history.items.map(c => c.id)).toEqual(['c1'])
    expect(chatCalls(stubs, 'ai.chats')[0].args[0].q || '').toBe('')
    await chat.loadHistory('  northwind ')
    expect(chatCalls(stubs, 'ai.chats')[1].args[0]).toEqual({ q: 'northwind' })
    expect(chat.history.items[0].snippet).toBe('…northwind…')
    chat.showHistory(false)
    expect(chat.view).toBe('chat')
  })

  it('open replays a saved chat: timeline, title, model, effort, expired jobs', async () => {
    const log = [
      { e: 'user', d: { text: 'What did Northwind bill me?' } },
      ...events('answer-citations').filter(e => e.event !== 'title').map(e => ({ e: e.event, d: e.data })),
      { e: 'user', d: { text: 'Summarize my inbox' } },
      ...events('job-estimate').map(e => ({ e: e.event, d: e.data }))
    ]
    const { chat, stubs } = setup({
      'ai.getChat': () => ({
        chat: { id: 'saved1', title: 'Northwind invoices due', titleAuto: true, createdAt: '2026-11-20T09:00:00.000Z', updatedAt: '2026-11-20T09:05:00.000Z', turns: 2, model: 'openai/gpt-6.2-sol', size: 900 },
        effort: 'high', log, paused: false, jobs: []
      })
    })
    await chat.loadModels({})
    chat.showHistory()
    expect(await chat.open('saved1')).toBe(true)
    expect(chatCalls(stubs, 'ai.getChat')[0].args[0]).toEqual({ id: 'saved1' })
    expect(chat.view).toBe('chat')
    expect(chat.chatId).toBe('saved1')
    expect(chat.title).toBe('Northwind invoices due')
    expect(chat.model).toBe('openai/gpt-6.2-sol')
    expect(chat.effort).toBe('high')
    expect(chat.status).toBe('idle')
    expect(chat.turn).toBe(2)
    expect(chat.items.filter(i => i.kind === 'user').map(i => i.text)).toEqual(['What did Northwind bill me?', 'Summarize my inbox'])
    expect(chat.items.filter(i => i.kind === 'tool').every(i => i.status !== 'running')).toBe(true)
    const job = chat.items.find(i => i.kind === 'proposal' && i.proposal.kind === 'job')
    expect(chat.jobs[job.proposal.id].status).toBe('expired')
    expect(Object.keys(chat.knownRefs).length).toBeGreaterThan(0)
  })

  it('open keeps a job estimate the server can still run, and a paused turn', async () => {
    const est = events('job-estimate').map(e => ({ e: e.event, d: e.data }))
    const id = est.find(x => x.e === 'proposal').d.proposal.id
    const { chat } = setup({
      'ai.getChat': () => ({
        chat: { id: 's2', title: 'Summary', titleAuto: false, createdAt: '2026-11-20T09:00:00.000Z', updatedAt: '2026-11-20T09:05:00.000Z', turns: 1, model: 'x/y', size: 9 },
        effort: null, log: [{ e: 'user', d: { text: 'Summarize my inbox' } }, ...est, { e: 'pause', d: { toolCalls: 50 } }], paused: true, jobs: [id]
      })
    })
    await chat.open('s2')
    expect(chat.jobs[id].status).toBe('open')
    expect(chat.paused).toBe(true)
  })

  it('open shows the error and drops a chat that is gone', async () => {
    const { chat } = setup({
      'ai.chats': () => ({ chats: [{ id: 'gone', title: 'Old', titleAuto: false, createdAt: '2026-11-20T09:00:00.000Z', updatedAt: '2026-11-20T09:00:00.000Z', turns: 1, model: '', size: 1 }] }),
      'ai.getChat': () => { throw apiError('NOT_FOUND', 'This chat is not saved.') }
    })
    await chat.loadHistory()
    const before = chat.chatId
    expect(await chat.open('gone')).toBe(false)
    expect(chat.history.error).toBe('This chat is not saved.')
    expect(chat.history.items).toEqual([])
    expect(chat.chatId).toBe(before)
  })

  it('toggleStep loads a step\'s query and result once, counting earlier calls with the same id', async () => {
    const detail = { id: 'x', name: 'search', args: '{\n  "text": "invoice"\n}', result: '{\n  "total": 2\n}', state: 'ok' }
    let fail = true
    const { chat, stubs } = setup({
      'ai.chat': () => events('answer-citations'),
      'ai.getStep': (p, q) => {
        if (fail) { fail = false; throw apiError('NOT_FOUND', 'Gone.') }
        return { ...detail, id: p.step, ...(q.back ? { name: 'older' } : {}) }
      }
    })
    await chat.send('Hi', emptyContext())
    await chat.send('Again', emptyContext())
    const tools = chat.items.filter(i => i.kind === 'tool')
    const first = tools[0]
    expect(tools.filter(t => t.toolId === first.toolId)).toHaveLength(2)
    await chat.toggleStep(first)
    expect(first.expanded).toBe(true)
    expect(first.details).toMatchObject({ status: 'failed', error: 'Gone.' })
    await chat.toggleStep(first)
    expect(first.expanded).toBe(false)
    await chat.toggleStep(first)
    expect(first.details.status).toBe('ok')
    expect(first.details.data.name).toBe('older')
    const calls = chatCalls(stubs, 'ai.getStep')
    expect(calls.at(-1).args.slice(0, 2)).toEqual([{ id: chat.chatId, step: first.toolId }, { back: 1 }])
    await chat.toggleStep(first)
    await chat.toggleStep(first)
    expect(chatCalls(stubs, 'ai.getStep')).toHaveLength(calls.length)
  })

  it('deletes one chat or all; deleting the open chat starts a new one', async () => {
    const list = { chats: ['a', 'b'].map(id => ({ id, title: id, titleAuto: false, createdAt: '2026-11-20T09:00:00.000Z', updatedAt: '2026-11-20T09:00:00.000Z', turns: 1, model: '', size: 1 })) }
    const { chat, stubs } = setup({ 'ai.chat': () => events('answer-citations'), 'ai.chats': () => structuredClone(list), 'ai.removeChats': () => ({ removed: 2 }) })
    await chat.send('Hi', emptyContext())
    const open = chat.chatId
    await chat.loadHistory()
    await chat.deleteChat('a')
    expect(chatCalls(stubs, 'ai.remove')[0].args[0]).toEqual({ id: 'a' })
    expect(chat.history.items.map(c => c.id)).toEqual(['b'])
    expect(chat.chatId).toBe(open)
    await chat.deleteChat(open)
    expect(chat.chatId).not.toBe(open)
    expect(chat.items).toEqual([])
    expect(await chat.deleteAllChats()).toBe(2)
    expect(chat.history.items).toEqual([])
  })

  it('New chat while running aborts the request', async () => {
    const h = hanging()
    const { chat } = setup({ 'ai.chat': h.impl })
    const p = chat.send('Hi', emptyContext())
    await Promise.resolve()
    await chat.newChat()
    await p
    expect(chat.items).toEqual([])
    expect(chat.status).toBe('idle')
  })

  it('Compact adds a Compacted line and the new context', async () => {
    const { chat, stubs } = setup({
      'ai.chat': () => events('answer-citations'),
      'ai.compact': () => ({ before: 900000, after: 40000, saved: 860000, context: { used: 40000, limit: 1000000, percent: 4 } })
    })
    await chat.send('Hi', emptyContext())
    expect(await chat.compact()).toBe(true)
    expect(chatCalls(stubs, 'ai.compact')[0].args[0]).toEqual({ chatId: chat.chatId })
    expect(chat.items.at(-1)).toMatchObject({ kind: 'compacted', saved: 860000, auto: false })
    expect(chat.context.percent).toBe(4)
  })

  it('a job runs with start_job and its progress, and Cancel marks it', async () => {
    const { chat, stubs } = setup({ 'ai.chat': body => events(body.action === 'start_job' ? 'job-run' : 'job-estimate') })
    await chat.send('Summarize my inbox', emptyContext())
    await chat.startJob('p3', emptyContext())
    expect(chatCalls(stubs)[1].args[0]).toMatchObject({ action: 'start_job', jobId: 'p3' })
    expect(chat.jobs.p3).toEqual({ status: 'done', progress: { done: 6, total: 6 } })
    await chat.cancelJob('p3')
    expect(chat.jobs.p3.status).toBe('cancelled')
  })

  it('looks up cited messages once and caps the lookups', async () => {
    const { chat, stubs } = setup()
    await chat.loadRef('INBOX/1762000001/1')
    await chat.loadRef('INBOX/1762000001/1')
    expect(chat.refInfo['INBOX/1762000001/1']).toEqual({ status: 'ok', from: 'Northwind Billing', date: '2026-11-16T09:00:00Z' })
    expect(chatCalls(stubs, 'mail.get')).toHaveLength(1)
    expect((await chat.loadRef('not a ref')).status).toBe('gone')
  })

  it('a ref whose uidValidity changed, or a missing message, is gone', async () => {
    const { chat } = setup({ 'mail.get': q => { if (q.uid === 9) throw apiError('NOT_FOUND'); return { ...message(q), uidValidity: 5 } } })
    expect((await chat.loadRef('INBOX/1762000001/1')).status).toBe('gone')
    expect((await chat.loadRef('INBOX/5/1')).status).toBe('ok')
    expect((await chat.loadRef('INBOX/5/9')).status).toBe('gone')
  })

  it('refs listed by done are verified, others are not', async () => {
    const { chat } = setup({ 'ai.chat': () => events('answer-citations') })
    await chat.send('Hi', emptyContext())
    expect(chat.isVerified('INBOX/1762000001/1')).toBe(true)
    expect(chat.isVerified('INBOX/1762000001/3')).toBe(false)
    await chat.newChat()
    expect(chat.isVerified('INBOX/1762000001/1')).toBe(false)
  })

  it('events and errors of an old request never reach the new chat', async () => {
    let late
    const { chat } = setup({
      'ai.chat': (body, { emit }) => new Promise((resolve, reject) => {
        // Ignores the abort, like a slow network: the events still come.
        late = { emit, resolve, reject }
      })
    })
    const p = chat.send('Old question', emptyContext())
    await Promise.resolve()
    await chat.newChat()
    const fresh = chat.chatId
    late.emit('text', { delta: 'old answer' })
    late.emit('done', { model: 'meta/muse-ember', effort: 'medium', promptTokens: 1, completionTokens: 1, cost: 0, toolCalls: 0, refs: ['INBOX/1762000001/1'] })
    late.reject(apiError('AI_CREDIT', 'late failure'))
    await p
    expect(chat.chatId).toBe(fresh)
    expect(chat.items).toEqual([])
    expect(chat.status).toBe('idle')
    expect(chat.isVerified('INBOX/1762000001/1')).toBe(false)

    const q = chat.send('Another', emptyContext())
    await Promise.resolve()
    const second = late
    chat.reset()
    second.emit('text', { delta: 'old' })
    second.resolve()
    await q
    expect(chat.items).toEqual([])
    expect(chat.status).toBe('idle')
  })

  it('does not depend on event order: usage and context before the tool steps', async () => {
    const usage = { model: 'meta/muse-ember', promptTokens: 1000, completionTokens: 10, cost: 0.0001 }
    const order = [
      { event: 'usage', data: usage },
      { event: 'context', data: { used: 1000, limit: 1000000, percent: 0.1 } },
      { event: 'tool', data: { id: 'call_1', name: 'search', status: 'running', summary: 'Searching' } },
      { event: 'tool', data: { id: 'call_1', name: 'search', status: 'done', summary: 'Searched INBOX: 1 match' } },
      { event: 'usage', data: usage },
      { event: 'context', data: { used: 2000, limit: 1000000, percent: 0.2 } },
      { event: 'tool', data: { id: 'call_2', name: 'unknown', status: 'error', summary: 'No tool frobnicate.' } },
      { event: 'text', data: { delta: 'Found it ' } },
      { event: 'usage', data: usage },
      { event: 'text', data: { delta: '[[INBOX/1762000001/1]].' } },
      { event: 'context', data: { used: 3000, limit: 1000000, percent: 0.3 } },
      { event: 'done', data: { ...usage, effort: 'medium', promptTokens: 3000, completionTokens: 30, cost: 0.0003, toolCalls: 2, refs: ['INBOX/1762000001/1'] } }
    ]
    const { chat } = setup({ 'ai.chat': () => order })
    await chat.send('Find it', emptyContext())
    expect(chat.items.map(i => i.kind)).toEqual(['user', 'tool', 'tool', 'answer', 'usage'])
    expect(chat.items[1]).toMatchObject({ toolId: 'call_1', status: 'done' })
    expect(chat.items[2]).toMatchObject({ name: 'unknown', status: 'error' })
    expect(chat.items[3].text).toBe('Found it [[INBOX/1762000001/1]].')
    expect(chat.usage.promptTokens).toBe(3000)
    expect(chat.context.percent).toBe(0.3)
    expect(chat.status).toBe('idle')
  })

  it('sign out clears the shared store', async () => {
    const stubs = pluginStubs({ api: { 'ai.chat': () => events('answer-citations') } })
    shared.attach({ api: stubs.$api })
    await shared.send('Hi', emptyContext())
    const id = shared.chatId
    clearStores()
    expect(shared.items).toEqual([])
    expect(shared.chatId).not.toBe(id)
  })

  it('MODELS fixture matches the models route', () => {
    expect(MODELS.models.some(m => m.default)).toBe(true)
  })
})
