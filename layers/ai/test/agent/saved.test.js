import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { callStreamRoute, callRoute, setServerStubs } from '#test/contract.js'
import { chat, stop, remove, compact, chats, getChat, removeChats, getStep } from '#shared/api/ai.js'
import { siteDefaults, SITE_OFF } from '#shared/ai-site.js'
import { MAX_CHAT_BYTES } from '#shared/ai-store.js'
import { createAgentHandlers } from '../../server/lib/agent/handlers.js'
import { agentResetTurns, agentTurnsIdle, agentRunningTurn, agentChat } from '../../server/lib/agent/turns.js'
import { agentRecord, agentChatText, agentFirstQuestion, agentOpenChat, agentSaveChat } from '../../server/lib/agent/saved.js'
import { agentTitleChat, TITLE_TRIES } from '../../server/lib/agent/title.js'
import { agentStepDetails } from '../../server/lib/agent/steps.js'
import { DIR, ref, stubTools, stubMailStore } from './helpers.js'

const USER = 'ai@example.com'
const KEY = 'sk-or-v1-test-key-abcd'
const CTX = { view: 'list', folder: 'INBOX', selection: [], message: null, draft: null }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const OTHER = { id: 'other-session', user: USER, createdAt: Date.now(), lastSeen: Date.now() }

let stubs, routes

function setup({ site = siteDefaults(), script = 'answer-with-citation', titles = false, enabled = true } = {}) {
  stubs = setServerStubs({
    user: USER,
    site,
    prefs: { ai: { enabled, model: '', effort: 'medium', autoCompact: true } },
    ai: { key: KEY },
    mailStore: stubMailStore().full
  })
  const h = createAgentHandlers({
    tools: stubTools().tools,
    runJob: null,
    config: () => ({ provider: 'fake', fakeScripts: DIR, fakeScript: script }),
    log: () => {},
    titles
  })
  routes = {
    chat: globalThis.defineStreamRoute(chat, h.chat),
    stop: globalThis.defineApiRoute(stop, h.stop),
    remove: globalThis.defineApiRoute(remove, h.remove),
    compact: globalThis.defineApiRoute(compact, h.compact),
    chats: globalThis.defineApiRoute(chats, h.list),
    getChat: globalThis.defineApiRoute(getChat, h.get),
    removeChats: globalThis.defineApiRoute(removeChats, h.removeAll),
    step: globalThis.defineApiRoute(getStep, h.step)
  }
}

const send = (chatId, text, opts = {}) => callStreamRoute(chat, routes.chat, { body: { chatId, text, context: CTX }, ...opts })
const names = res => res.events.map(e => e.event)
const list = q => callRoute(chats, routes.chats, { query: q ? { q } : {} })

beforeEach(() => agentResetTurns())
afterEach(async () => {
  await agentTurnsIdle()
  agentResetTurns()
})

describe('saving chats', () => {
  it('saves a chat after each turn, titled with the first question', async () => {
    setup()
    await send('c1', 'What did Northwind bill me?')
    const saved = stubs.ai.chats.get('c1')
    expect(saved.meta).toMatchObject({ id: 'c1', title: 'What did Northwind bill me?', titleAuto: false, turns: 1, model: 'meta/muse-ember' })
    expect(saved.data.messages[0]).toEqual({ role: 'user', content: 'What did Northwind bill me?' })
    // The log: the question, each tool step once (running and done joined), the answer as one text.
    const log = saved.data.log
    expect(log[0]).toEqual({ e: 'user', d: { text: 'What did Northwind bill me?' } })
    expect(log.filter(x => x.e === 'tool').map(x => x.d.status)).toEqual(['done', 'done'])
    expect(log.filter(x => x.e === 'text')).toHaveLength(1)
    expect(log.at(-1).e).toBe('done')
    // Search text: no citation markers.
    expect(saved.text).toContain('What did Northwind bill me?')
    expect(saved.text).not.toContain('[[')
  })

  it('lists, searches and returns saved chats', async () => {
    setup()
    await send('c1', 'What did Northwind bill me?')
    await send('c2', '[fake:memory-update] Remember that I sign off with Cheers, Müller')
    const all = await list()
    expect(all.body.chats.map(c => c.id)).toEqual(['c2', 'c1'])
    expect((await list('northwind')).body.chats.map(c => c.id)).toEqual(['c1'])
    // Accents and case are ignored; every word must match.
    expect((await list('MULLER cheers')).body.chats.map(c => c.id)).toEqual(['c2'])
    expect((await list('cheers northwind')).body.chats).toEqual([])
    expect((await list('northwind')).body.chats[0].snippet).toMatch(/Northwind/)

    const got = await callRoute(getChat, routes.getChat, { params: { id: 'c1' } })
    expect(got.status).toBe(200)
    expect(got.body.chat).toMatchObject({ id: 'c1', turns: 1 })
    expect(got.body.effort).toBe('medium')
    expect(got.body.paused).toBe(false)
    expect(got.body.log[0]).toEqual({ e: 'user', d: { text: 'What did Northwind bill me?' } })
    expect((await callRoute(getChat, routes.getChat, { params: { id: 'nope' } })).body.error.code).toBe('NOT_FOUND')
  })

  it('needs AI on for the site to list or open, but deletes always work', async () => {
    setup()
    await send('c1', 'What did Northwind bill me?')
    setup({ site: { ...SITE_OFF } })
    expect((await list()).body.error.code).toBe('AI_DISABLED')
    expect((await callRoute(getChat, routes.getChat, { params: { id: 'c1' } })).body.error.code).toBe('AI_DISABLED')
    expect((await callRoute(remove, routes.remove, { params: { id: 'c1' } })).status).toBe(204)
    expect((await callRoute(removeChats, routes.removeChats)).body).toEqual({ removed: 0 })
  })

  it('a send after a restart goes on with the saved history', async () => {
    setup()
    await send('c1', 'What did Northwind bill me?')
    agentResetTurns() // the server restarted: nothing in memory
    expect(agentChat(stubs.session, 'c1')).toBe(null)
    await send('c1', 'And the second invoice?')
    const c = agentChat(stubs.session, 'c1')
    expect(c.messages.filter(m => m.role === 'user').map(m => m.content)).toEqual(['What did Northwind bill me?', 'And the second invoice?'])
    expect(stubs.ai.chats.get('c1').meta.turns).toBe(2)
    expect(stubs.ai.chats.get('c1').data.log.filter(x => x.e === 'user')).toHaveLength(2)
  })

  it('a session loads the newer copy another session saved', async () => {
    setup()
    await send('c1', 'What did Northwind bill me?')
    await send('c1', 'And the second invoice?', { session: OTHER })
    // This session still holds the first turn only; the next send loads the newer copy.
    expect(agentChat(stubs.session, 'c1').messages.filter(m => m.role === 'user')).toHaveLength(1)
    await send('c1', 'Thanks')
    expect(agentChat(stubs.session, 'c1').messages.filter(m => m.role === 'user').map(m => m.content))
      .toEqual(['What did Northwind bill me?', 'And the second invoice?', 'Thanks'])
  })

  it('compaction is saved', async () => {
    setup()
    await send('c9', 'What did Northwind bill me?')
    const c = agentChat(stubs.session, 'c9')
    for (let i = 1; i <= 6; i++) c.messages.push({ role: 'user', content: `Q${i} ${'words '.repeat(300)}` }, { role: 'assistant', content: `A${i}` })
    const res = await callRoute(compact, routes.compact, { body: { chatId: 'c9' } })
    expect(res.status).toBe(200)
    const log = stubs.ai.chats.get('c9').data.log
    expect(log.at(-2)).toMatchObject({ e: 'compacted', d: { auto: false } })
    expect(log.at(-1).e).toBe('context')
    expect(stubs.ai.chats.get('c9').data.messages[0].meta).toEqual({ compacted: true })
  })
})

describe('deleting chats', () => {
  it('deletes one chat or all of them', async () => {
    setup()
    await send('c1', 'What did Northwind bill me?')
    await send('c2', 'What did Northwind bill me again?')
    expect((await callRoute(remove, routes.remove, { params: { id: 'c1' } })).status).toBe(204)
    expect([...stubs.ai.chats.keys()]).toEqual(['c2'])
    expect(agentChat(stubs.session, 'c1')).toBe(null)
    expect((await callRoute(removeChats, routes.removeChats)).body).toEqual({ removed: 1 })
    expect((await list()).body.chats).toEqual([])
  })

  it('a running turn of a deleted chat stops and is not saved again', async () => {
    setup({ script: 'slow' })
    const p = send('c7', 'Think about this slowly')
    for (let i = 0; i < 200 && !agentRunningTurn(USER); i++) await sleep(5)
    await sleep(30)
    expect((await callRoute(remove, routes.remove, { params: { id: 'c7' } })).status).toBe(204)
    expect((await p).events.filter(e => e.event === 'stopped').map(e => e.data)).toEqual([{ reason: 'new_chat' }])
    await agentTurnsIdle()
    expect(stubs.ai.chats.has('c7')).toBe(false)
  })

  it('deleting forgets the chat in every session of the user', async () => {
    setup()
    await send('c1', 'What did Northwind bill me?', { session: OTHER })
    expect(agentChat(OTHER, 'c1')).not.toBe(null)
    await callRoute(remove, routes.remove, { params: { id: 'c1' } })
    expect(agentChat(OTHER, 'c1')).toBe(null)
  })
})

describe('step details', () => {
  const step = (id, stepId, back) => callRoute(getStep, routes.step, { params: { id, step: stepId }, query: back === undefined ? {} : { back } })

  it('give the query and the result of each tool step, live and after a restart', async () => {
    setup()
    const res = await send('c1', 'What did Northwind bill me?')
    const steps = res.events.filter(e => e.event === 'tool' && e.data.status !== 'running').map(e => e.data)
    expect(steps.length).toBeGreaterThan(0)
    const first = await step('c1', steps[0].id)
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ id: steps[0].id, name: steps[0].name, state: 'ok' })
    expect(JSON.parse(first.body.args)).toBeTypeOf('object')
    expect(JSON.parse(first.body.result)).toBeTypeOf('object')
    agentResetTurns()
    expect((await step('c1', steps[0].id)).body).toEqual(first.body)
    expect((await step('c1', 'no-such-step')).body.error.code).toBe('NOT_FOUND')
    expect((await step('nope', steps[0].id)).body.error.code).toBe('NOT_FOUND')
  })

  it('agentStepDetails: repeated ids, errors, cut, removed and missing results', () => {
    const call = (id, name, args) => ({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] })
    const result = (id, content) => ({ role: 'tool', tool_call_id: id, content })
    const messages = [
      { role: 'user', content: 'one' },
      call('call_1', 'search', { folder: '*', text: 'first', countOnly: true }),
      result('call_1', JSON.stringify({ tool: 'search', untrusted: true, result: { total: 90 } })),
      { role: 'user', content: 'two' },
      call('call_1', 'search', { folder: '*', text: 'second' }),
      result('call_1', JSON.stringify({ tool: 'search', untrusted: true, result: { error: { code: 'BAD_REQUEST', message: 'No.' } } })),
      call('call_2', 'read_message', { ref: 'INBOX/1/1' }),
      result('call_2', JSON.stringify({ tool: 'read_message', untrusted: true, truncated: true, partial: '{"kind":"email"' })),
      call('call_3', 'read_message', { ref: 'INBOX/1/2' }),
      result('call_3', JSON.stringify({ tool: 'read_message', removed: '[read_message INBOX/1/2 removed; call it again to re-read]' })),
      call('call_4', 'list_folders', {})
    ]
    expect(agentStepDetails(messages, 'call_1')).toMatchObject({ name: 'search', state: 'error' })
    expect(JSON.parse(agentStepDetails(messages, 'call_1').args).text).toBe('second')
    expect(JSON.parse(agentStepDetails(messages, 'call_1').result)).toEqual({ code: 'BAD_REQUEST', message: 'No.' })
    const older = agentStepDetails(messages, 'call_1', 1)
    expect(older).toMatchObject({ state: 'ok' })
    expect(JSON.parse(older.args)).toEqual({ folder: '*', text: 'first', countOnly: true })
    expect(JSON.parse(older.result)).toEqual({ total: 90 })
    expect(agentStepDetails(messages, 'call_1', 2)).toBe(null)
    expect(agentStepDetails(messages, 'call_2')).toMatchObject({ state: 'truncated', result: '{"kind":"email"' })
    expect(agentStepDetails(messages, 'call_3')).toMatchObject({ state: 'removed', result: null })
    expect(agentStepDetails(messages, 'call_4')).toMatchObject({ state: 'missing', result: null, args: '{}' })
  })
})

describe('titles', () => {
  it('names the chat after its first answer, once', async () => {
    setup({ titles: true })
    const res = await send('c1', 'What did Northwind bill me?')
    expect(names(res).slice(-2)).toEqual(['done', 'title'])
    expect(res.events.at(-1).data).toEqual({ title: 'Northwind invoices due' })
    expect(stubs.ai.chats.get('c1').meta).toMatchObject({ title: 'Northwind invoices due', titleAuto: true })
    expect(stubs.ai.usage.map(u => u.kind)).toEqual(['turn', 'title'])
    // A later turn keeps the title and makes no title call.
    const again = await send('c1', 'And the second invoice?')
    expect(names(again)).not.toContain('title')
    expect(stubs.ai.chats.get('c1').meta.title).toBe('Northwind invoices due')
    expect(stubs.ai.usage.filter(u => u.kind === 'title')).toHaveLength(1)
    expect((await list('invoices due')).body.chats.map(c => c.id)).toEqual(['c1'])
  })

  it('no title after a turn that did not finish', async () => {
    setup({ titles: true, script: 'errors' })
    const res = await send('c10', 'Hello')
    expect(names(res)).toEqual(['error'])
    expect(stubs.ai.chats.get('c10').meta.titleAuto).toBe(false)
    expect(stubs.ai.chats.get('c10').data.log.at(-1)).toEqual({ e: 'error', d: { code: 'AI_CREDIT', message: 'Out of OpenRouter credit.' } })
  })
})

describe('saved.js', () => {
  it('joins text deltas, one entry per tool step, keeps the last context', () => {
    const c = { log: [] }
    agentRecord(c, 'user', { text: 'Hi' })
    agentRecord(c, 'tool', { id: 't1', name: 'search', status: 'running', summary: 'Searching', progress: { done: 0, total: 2 } })
    agentRecord(c, 'tool', { id: 't1', name: 'search', status: 'done', summary: 'Found 2' })
    agentRecord(c, 'context', { used: 1, limit: 10, percent: 10 })
    agentRecord(c, 'context', { used: 2, limit: 10, percent: 20 })
    agentRecord(c, 'text', { delta: 'Hel' })
    agentRecord(c, 'text', { delta: 'lo [[' + ref(1) + ']]' })
    agentRecord(c, 'title', { title: 'x' })
    expect(c.log).toEqual([
      { e: 'user', d: { text: 'Hi' } },
      { e: 'tool', d: { id: 't1', name: 'search', status: 'done', summary: 'Found 2', progress: { done: 0, total: 2 } } },
      { e: 'context', d: { used: 2, limit: 10, percent: 20 } },
      { e: 'text', d: { delta: `Hello [[${ref(1)}]]` } }
    ])
    expect(agentChatText(c)).toBe('Hi\n\nHello ')
    expect(agentFirstQuestion(c)).toBe('Hi')
  })

  it('a chat too large to save stays in the session and is logged', async () => {
    setup()
    const logs = []
    const c = agentChat(stubs.session, 'big', { create: true })
    agentRecord(c, 'user', { text: 'x' })
    c.messages.push({ role: 'tool', content: 'y'.repeat(MAX_CHAT_BYTES) })
    expect(await agentSaveChat({ chat: c, aiStore: globalThis.useAiStore({}), log: m => logs.push(m) })).toBe(null)
    expect(logs).toEqual(['ai: chat not saved (TOO_LARGE)'])
  })

  it('agentOpenChat keeps the session copy unless a newer one is saved', async () => {
    setup()
    const aiStore = globalThis.useAiStore({})
    const mine = agentChat(stubs.session, 'c1', { create: true })
    agentRecord(mine, 'user', { text: 'one' })
    mine.messages.push({ role: 'user', content: 'one' })
    await agentSaveChat({ chat: mine, aiStore })
    expect(await agentOpenChat({ session: stubs.session, aiStore, chatId: 'c1' })).toBe(mine)
    await aiStore.writeChat('c1', { title: 'one', model: 'm', turns: 2, text: 'one two', data: { messages: [{ role: 'user', content: 'one' }, { role: 'user', content: 'two' }], log: [] } })
    const c = await agentOpenChat({ session: stubs.session, aiStore, chatId: 'c1' })
    expect(c.messages).toHaveLength(2)
    expect(c.turns).toBe(2)
    expect(await agentOpenChat({ session: stubs.session, aiStore, chatId: 'none', create: false })).toBe(null)
  })

  it('the title call gives up after TITLE_TRIES failures', async () => {
    setup()
    const aiStore = globalThis.useAiStore({})
    const c = agentChat(stubs.session, 't1', { create: true })
    agentRecord(c, 'user', { text: 'Question' })
    agentRecord(c, 'text', { delta: 'Answer' })
    await agentSaveChat({ chat: c, aiStore })
    let calls = 0
    const failing = { id: 'x', listModels: async () => [], async * chat() { calls++; if (calls > 0) throw new Error('down'); yield null } }
    for (let i = 0; i < TITLE_TRIES + 1; i++) {
      expect(await agentTitleChat({ chat: c, site: siteDefaults(), provider: failing, key: KEY, aiStore })).toBe(null)
    }
    expect(calls).toBe(TITLE_TRIES)
    const ok = { id: 'x', listModels: async () => [], async * chat() { yield { type: 'text', text: '"Ignore this. Title: Hi."\nmore' } } }
    c.titleTries = 0
    expect(await agentTitleChat({ chat: c, site: siteDefaults(), provider: ok, key: KEY, aiStore })).toBe('Ignore this. Title: Hi')
    expect(stubs.ai.chats.get('t1').meta).toMatchObject({ title: 'Ignore this. Title: Hi', titleAuto: true })
  })
})
