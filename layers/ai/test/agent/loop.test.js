import { describe, it, expect, vi } from 'vitest'
import { BoomailError } from '#shared/errors.js'
import { runAgentTurn, agentRepairHistory } from '../../server/lib/agent/loop.js'
import { createAiFakeProvider } from '../../server/lib/providers/fake.js'
import { siteDefaults } from '#shared/ai-site.js'
import { collector, stubTools, turnOpts, ref, UIDV, newChat, envelope } from './helpers.js'

const lastToolMessage = (provider, n) => {
  const msgs = provider.requests[n].messages
  return JSON.parse(msgs[msgs.length - 1].content)
}

describe('agent loop', () => {
  it('answers with tools, citations, usage, context and done', async () => {
    const c = collector()
    const { tools, calls } = stubTools()
    const { opts, provider, aiState, chat } = turnOpts({ script: 'answer-with-citation', tools, emit: c.emit, text: 'What did Northwind bill me?' })
    const r = await runAgentTurn(opts)
    expect(r).toEqual({ status: 'done' })
    expect(c.names()).toEqual([
      'usage', 'context', 'tool', 'tool',
      'usage', 'context', 'tool', 'tool',
      'text', 'text', 'usage', 'context', 'done'
    ])
    expect(c.events[2].data).toEqual({ id: 'call_1', name: 'search', status: 'running', summary: 'Searching INBOX for Northwind' })
    expect(c.events[3].data).toEqual({ id: 'call_1', name: 'search', status: 'done', summary: 'Searched INBOX: 2 matches' })
    expect(c.events[7].data.summary).toBe('Read "Invoice 2026-117"')
    expect(c.events[1].data).toEqual({ used: 2400, limit: 1000000, percent: 0.24 })
    expect(c.events.at(-1).data).toEqual({
      model: 'meta/muse-ember', effort: 'medium', promptTokens: 8600, completionTokens: 95, cost: 0.000908, toolCalls: 2,
      refs: [ref(1), ref(6)]
    })
    expect(calls).toEqual([
      ['search', { folder: 'INBOX', text: 'Northwind', where: 'from', countOnly: false, page: 1, size: 20 }],
      ['read_message', { ref: ref(1), offset: 0, maxChars: 60000, quoted: false }]
    ])
    // The system prompt goes first, and every tool result is marked untrusted.
    expect(provider.requests[0].messages[0]).toEqual({ role: 'system', content: 'SYSTEM PROMPT' })

    expect(lastToolMessage(provider, 1)).toMatchObject({ tool: 'search', untrusted: true })
    expect(lastToolMessage(provider, 2)).toMatchObject({ tool: 'read_message', untrusted: true, result: { kind: 'email', untrusted: true } })
    // Meta never reaches the provider.
    for (const req of provider.requests) for (const m of req.messages) expect(m.meta).toBeUndefined()
    // One usage line, counts only.
    expect(aiState.usage).toHaveLength(1)
    expect(aiState.usage[0]).toMatchObject({ kind: 'turn', model: 'meta/muse-ember', promptTokens: 8600, completionTokens: 95, cost: 0.000908, toolCalls: 2 })
    expect(Object.keys(aiState.usage[0]).sort()).toEqual(['completionTokens', 'cost', 'kind', 'model', 'promptTokens', 'time', 'toolCalls'])
    expect(chat.messages.map(m => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant'])
  })

  it('offers only the tools it has', async () => {
    const c = collector()
    const { tools } = stubTools()
    const { opts, provider } = turnOpts({ script: 'answer-with-citation', tools, emit: c.emit, text: 'Northwind?' })
    await runAgentTurn(opts)
    expect(provider.requests[0].tools.sort()).toEqual(Object.keys(tools).sort())
  })

  it('returns bad arguments and unknown tools to the model as tool errors', async () => {
    const c = collector()
    const { tools, calls } = stubTools()
    const { opts, provider } = turnOpts({ script: 'bad-args', tools, emit: c.emit })
    await runAgentTurn(opts)
    const steps = c.events.filter(e => e.event === 'tool').map(e => e.data)
    // send_mail is not a tool: it shows as unknown, and no tool runs.
    expect(steps).toEqual([
      { id: 'call_1', name: 'read_message', status: 'running', summary: 'Reading a message' },
      { id: 'call_1', name: 'read_message', status: 'error', summary: 'Arguments are not valid JSON.' },
      { id: 'call_2', name: 'unknown', status: 'running', summary: 'Calling a tool that does not exist' },
      { id: 'call_2', name: 'unknown', status: 'error', summary: 'There is no such tool. Nothing ran.' }
    ])
    expect(calls).toEqual([])
    const msgs = provider.requests[1].messages
    const results = msgs.filter(m => m.role === 'tool').map(m => JSON.parse(m.content))
    expect(results[0]).toMatchObject({ tool: 'read_message', result: { error: { code: 'BAD_REQUEST' } } })
    expect(results[1]).toMatchObject({ tool: 'send_mail', untrusted: false, result: { error: { code: 'BAD_REQUEST' } } })
    expect(c.events.at(-1).data.toolCalls).toBe(2)
  })

  it('reports a field error like the recorded tool-error stream', async () => {
    const c = collector()
    const script = { name: 'x', doc: 'Bad ref.', calls: [
      { chunks: [{ type: 'tool_call', id: 'call_1', name: 'read_message', args: { ref: 'first' } }, { type: 'done', finish: 'tool_calls' }] },
      { expect: { lastRole: 'tool' }, chunks: [{ type: 'text', text: 'Which message do you mean?' }, { type: 'done', finish: 'stop' }] }
    ] }
    const { opts } = turnOpts({ script, tools: stubTools().tools, emit: c.emit })
    await runAgentTurn(opts)
    expect(c.events.find(e => e.data.status === 'error').data.summary).toBe('ref: Has the wrong format.')
  })

  it('turns tool failures and bad results into tool errors', async () => {
    const c = collector()
    const log = vi.fn()
    const { tools } = stubTools({
      search: () => { throw new BoomailError('NOT_FOUND', 'There is no folder "Nope".', { field: 'folder' }) },
      read_message: () => ({ kind: 'email' })
    })
    const { opts, provider } = turnOpts({ script: 'answer-with-citation', tools, emit: c.emit, text: 'Northwind', log })
    await runAgentTurn(opts)
    const errors = c.events.filter(e => e.event === 'tool' && e.data.status === 'error').map(e => e.data.summary)
    expect(errors).toEqual(['folder: There is no folder "Nope".', 'The tool gave a bad result.'])
    expect(lastToolMessage(provider, 1)).toMatchObject({ result: { error: { code: 'NOT_FOUND', field: 'folder' } } })
    expect(lastToolMessage(provider, 2)).toMatchObject({ result: { error: { code: 'INTERNAL' } } })
    expect(log.mock.calls.map(x => x[0]).join('\n')).not.toMatch(/Invoice|Northwind/)
  })

  it('hides a crashing tool\'s message from the user and the log', async () => {
    const c = collector()
    const log = vi.fn()
    const { tools } = stubTools({ search: () => { throw new Error('mail text: SECRET') } })
    const { opts } = turnOpts({ script: 'answer-with-citation', tools, emit: c.emit, text: 'Northwind', log })
    await runAgentTurn(opts)
    expect(c.events.find(e => e.data?.status === 'error').data.summary).toBe('The tool failed.')
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET')
  })

  it('lets tools send only proposal, memory, tool and usage events', async () => {
    const c = collector()
    const { tools } = stubTools({ search: ctx => { ctx.emit('done', {}); return {} } })
    const { opts } = turnOpts({ script: 'answer-with-citation', tools, emit: c.emit, text: 'Northwind' })
    await runAgentTurn(opts)
    expect(c.events.filter(e => e.event === 'done')).toHaveLength(1)
    expect(c.events.find(e => e.data?.status === 'error').data.summary).toBe('The tool failed.')
  })

  it('gives tools a read-only ctx with the contract keys', async () => {
    const c = collector()
    let seen
    const { tools } = stubTools({ list_folders: ctx => { seen = ctx; return { folders: [], truncated: false } } })
    const script = { name: 'x', doc: 'One tool.', calls: [
      { chunks: [{ type: 'tool_call', id: 'call_1', name: 'list_folders', args: {} }, { type: 'done', finish: 'tool_calls' }] },
      { chunks: [{ type: 'text', text: 'ok' }, { type: 'done', finish: 'stop' }] }
    ] }
    const { opts } = turnOpts({ script, tools, emit: c.emit })
    await runAgentTurn(opts)
    for (const k of ['mailStore', 'aiStore', 'provider', 'session', 'emit', 'signal', 'prefs', 'site', 'chat']) expect(seen).toHaveProperty(k)
    expect(seen.mailStore.moveMessages).toBeUndefined()
    expect(seen.mailStore.deleteMessages).toBeUndefined()
    expect(seen.chat).toMatchObject({ id: 'c1', model: 'meta/muse-ember', effort: 'medium' })
    expect(seen.chat.jobs).toBeInstanceOf(Map)
    expect(seen.callId).toBe('call_1')
    expect(seen.session).toEqual({ id: 's1', user: 'ai@example.com' })
    expect(seen.prefs('ai')).toMatchObject({ autoCompact: true })
  })

  it('pauses after pauseAfterToolCalls tool calls and continues', async () => {
    const c = collector()
    const { tools, calls } = stubTools()
    const { opts, aiState, chat } = turnOpts({ script: 'pause', tools, emit: c.emit, text: 'List my folders' })
    expect(await runAgentTurn(opts)).toEqual({ status: 'paused' })
    expect(calls).toHaveLength(50)
    expect(c.names().slice(-1)).toEqual(['pause'])
    expect(c.events.at(-1).data).toEqual({ toolCalls: 50 })
    expect(chat.paused).toBeTruthy()
    expect(aiState.usage).toHaveLength(0)

    const c2 = collector()
    expect(await runAgentTurn({ ...opts, action: 'continue', emit: c2.emit, text: undefined })).toEqual({ status: 'done' })
    expect(c2.names()).toEqual(['text', 'usage', 'context', 'done'])
    expect(c2.events.at(-1).data).toMatchObject({ toolCalls: 50, promptTokens: 14000, completionTokens: 415 })
    expect(chat.paused).toBe(null)
    expect(aiState.usage).toHaveLength(1)
    expect(aiState.usage[0]).toMatchObject({ toolCalls: 50, promptTokens: 14000 })
  })

  it('holds tool calls past the limit and runs them on continue', async () => {
    const c = collector()
    const { tools, calls } = stubTools()
    const site = { ...siteDefaults(), pauseAfterToolCalls: 2 }
    const many = n => Array.from({ length: n }, (_, i) => ({ type: 'tool_call', id: `t${i}`, name: 'list_folders', args: {} }))
    const script = { name: 'x', doc: 'Three tools.', calls: [
      { chunks: [...many(3), { type: 'done', finish: 'tool_calls' }] },
      { expect: { lastRole: 'tool' }, chunks: [{ type: 'text', text: 'ok' }, { type: 'done', finish: 'stop' }] }
    ] }
    const { opts, chat } = turnOpts({ script, tools, emit: c.emit, site })
    await runAgentTurn(opts)
    expect(calls).toHaveLength(2)
    expect(chat.paused.state.pending).toHaveLength(1)
    const c2 = collector()
    await runAgentTurn({ ...opts, action: 'continue', emit: c2.emit })
    expect(calls).toHaveLength(3)
    expect(c2.events.at(-1).data.toolCalls).toBe(3)
  })

  it('ends a paused turn when the user sends again', async () => {
    const c = collector()
    const { tools } = stubTools()
    const site = { ...siteDefaults(), pauseAfterToolCalls: 1 }
    const script = { name: 'x', doc: 'Pause then send.', calls: [
      { chunks: [{ type: 'tool_call', id: 'a', name: 'list_folders', args: {} }, { type: 'tool_call', id: 'b', name: 'list_folders', args: {} }, { type: 'usage', promptTokens: 10, completionTokens: 1, cost: null }, { type: 'done', finish: 'tool_calls' }] },
      { expect: { lastRole: 'user' }, chunks: [{ type: 'text', text: 'Hi again' }, { type: 'done', finish: 'stop' }] }
    ] }
    const { opts, chat, aiState } = turnOpts({ script, tools, emit: c.emit, site })
    await runAgentTurn(opts)
    expect(chat.paused).toBeTruthy()
    await runAgentTurn({ ...opts, text: 'Never mind', emit: collector().emit })
    expect(chat.paused).toBe(null)
    // The held call got a "not run" result, so the history stays valid.
    const b = chat.messages.find(m => m.role === 'tool' && m.tool_call_id === 'b')
    expect(JSON.parse(b.content).result.error.message).toMatch(/Not run/)
    expect(aiState.usage.map(u => u.promptTokens)).toEqual([10, 0])
  })

  it('stops with the abort reason and keeps the partial answer', async () => {
    const c = collector()
    const ac = new AbortController()
    const { opts, chat, aiState } = turnOpts({ script: 'slow', emit: c.emit, signal: ac.signal })
    setTimeout(() => ac.abort('user'), 300)
    expect(await runAgentTurn(opts)).toEqual({ status: 'stopped', reason: 'user' })
    expect(c.events).toEqual([{ event: 'text', data: { delta: 'Let me think' } }, { event: 'text', data: { delta: ' about that' } }, { event: 'stopped', data: { reason: 'user' } }])
    expect(chat.messages.at(-1)).toEqual({ role: 'assistant', content: 'Let me think about that' })
    expect(aiState.usage).toHaveLength(0)
  })

  it('stops during a tool and repairs the history', async () => {
    const c = collector()
    const ac = new AbortController()
    const { tools } = stubTools({ list_messages: async () => { ac.abort('signout'); await new Promise(r => setTimeout(r, 5)); return null } })
    const { opts, chat, aiState } = turnOpts({ script: 'injection-ignore', tools, emit: c.emit, signal: ac.signal })
    expect(await runAgentTurn(opts)).toEqual({ status: 'stopped', reason: 'signout' })
    expect(c.names()).toEqual(['usage', 'context', 'tool', 'stopped'])
    expect(c.events[2].data.status).toBe('running')
    const last = chat.messages.at(-1)
    expect(last.role).toBe('tool')
    expect(JSON.parse(last.content).result.error.message).toMatch(/Not run/)
    expect(aiState.usage).toHaveLength(1)
  })

  it('maps an unknown abort reason to closed', async () => {
    const c = collector()
    const ac = new AbortController()
    ac.abort(new Error('x'))
    const { opts } = turnOpts({ script: 'slow', emit: c.emit, signal: ac.signal })
    expect(await runAgentTurn(opts)).toEqual({ status: 'stopped', reason: 'closed' })
  })

  it('throws provider errors and still records the usage so far', async () => {
    const c = collector()
    const script = { name: 'x', doc: 'Credit runs out.', calls: [
      { chunks: [{ type: 'tool_call', id: 'a', name: 'list_folders', args: {} }, { type: 'usage', promptTokens: 100, completionTokens: 5, cost: 0.01 }, { type: 'done', finish: 'tool_calls' }] },
      { error: { code: 'AI_CREDIT', message: 'Out of OpenRouter credit.' } }
    ] }
    const { opts, aiState } = turnOpts({ script, tools: stubTools().tools, emit: c.emit })
    await expect(runAgentTurn(opts)).rejects.toMatchObject({ code: 'AI_CREDIT' })
    expect(aiState.usage[0]).toMatchObject({ promptTokens: 100, cost: 0.01, toolCalls: 1 })
  })

  it('needs a paused turn to continue', async () => {
    const { opts } = turnOpts({ script: 'slow', emit: collector().emit })
    await expect(runAgentTurn({ ...opts, action: 'continue' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('passes proposals from tools to the stream', async () => {
    const c = collector()
    const { tools } = stubTools()
    const { opts } = turnOpts({ script: 'draft-reply', tools, emit: c.emit, text: 'Reply to this' })
    await runAgentTurn(opts)
    expect(c.events.find(e => e.event === 'proposal').data.proposal).toMatchObject({ kind: 'draft', to: ['billing@northwind.example'], ref: ref(1) })
  })

  it('runs an accepted job and lets the model answer from its result', async () => {
    const c = collector()
    const { tools } = stubTools()
    const chat = newChat('c4')
    const first = turnOpts({ script: 'summarize-job', tools, emit: c.emit, chat, text: 'Summarize my inbox' })
    await runAgentTurn(first.opts)
    expect(chat.jobs.has('p3')).toBe(true)

    const runJob = vi.fn(async (ctx, jobId) => {
      expect(jobId).toBe('p3')
      expect(ctx.chat.jobs.get('p3').estimate.id).toBe('p3')
      ctx.emit('tool', { id: `job_${jobId}`, name: 'summarize_job', status: 'running', summary: 'Summarizing INBOX', progress: { done: 0, total: 2 } })
      const items = [{ ref: ref(1), text: 'Invoice' }, { ref: ref(4), text: 'Bank' }]
      for await (const chunk of ctx.provider.chat({ model: 'meta/muse-ember', messages: [{ role: 'user', content: JSON.stringify({ untrusted: true, messages: items }) }] })) expect(chunk.type).toBeTruthy()
      ctx.emit('tool', { id: `job_${jobId}`, name: 'summarize_job', status: 'done', summary: 'Summarized 2 messages', progress: { done: 2, total: 2 } })
      return { proposal: jobId, untrusted: true, done: 2, total: 2, stopped: false, points: items, truncated: false }
    })
    const script = { name: 'job', doc: 'The job call, then the answer.', calls: [
      { chunks: [{ type: 'text', text: '{{ref:INBOX:1}} Invoice' }, { type: 'usage', promptTokens: 12100, completionTokens: 300, cost: 0.00136 }, { type: 'done', finish: 'stop' }] },
      { expect: { toolResult: 'summarize_job', contains: ['Start on the summary job p3'] }, chunks: [{ type: 'text', text: '- Two invoices [[{{ref:INBOX:1}}]].' }, { type: 'usage', promptTokens: 4000, completionTokens: 80, cost: 0.00044 }, { type: 'done', finish: 'stop' }] }
    ] }
    const c2 = collector()
    const provider = createAiFakeProvider({ script, uidValidity: async () => UIDV })
    const r = await runAgentTurn({ ...first.opts, provider, action: 'start_job', jobId: 'p3', text: undefined, runJob, emit: c2.emit })
    expect(r.status).toBe('done')
    expect(c2.names()).toEqual(['tool', 'tool', 'text', 'usage', 'context', 'done'])
    expect(c2.events.at(-1).data).toMatchObject({ promptTokens: 16100, completionTokens: 380, cost: 0.0018, toolCalls: 1, refs: [ref(1), ref(4)] })
    const toolMsg = provider.requests[1].messages.at(-1)
    expect(JSON.parse(toolMsg.content)).toMatchObject({ tool: 'summarize_job', untrusted: true })
    // The job wrote its own usage line; the turn's line has only the loop's call.
    expect(first.aiState.usage.at(-1)).toMatchObject({ kind: 'turn', promptTokens: 4000, toolCalls: 1 })
  })

  it('refuses start_job without a runner or a job', async () => {
    const { opts, chat } = turnOpts({ script: 'slow', emit: collector().emit })
    await expect(runAgentTurn({ ...opts, action: 'start_job', jobId: 'p9' })).rejects.toMatchObject({ code: 'INTERNAL' })
    const runJob = async () => { throw new BoomailError('NOT_FOUND', 'This job is no longer available.', { field: 'jobId' }) }
    await expect(runAgentTurn({ ...opts, action: 'start_job', jobId: 'p9', runJob })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(chat.messages).toEqual([])
  })

  it('auto-compacts before a call that would pass 80%', async () => {
    const c = collector()
    const chat = newChat()
    for (let i = 1; i <= 6; i++) {
      chat.messages.push({ role: 'user', content: `Question ${i}` }, { role: 'assistant', content: `Answer ${i} ${'detail '.repeat(300)}` })
    }
    chat.contextAt = { used: 820000, chars: 13 + 12 * 2200 }
    const compactProvider = createAiFakeProvider({ script: 'compact', dir: 'test/fixtures/ai/providers', uidValidity: async () => UIDV })
    const script = { name: 'x', doc: 'After compaction.', calls: [
      { expect: { contains: ['Summary so far'], notContains: ['Question 1'] }, chunks: [{ type: 'text', text: 'Invoice 2026-118' }, { type: 'usage', promptTokens: 41500, completionTokens: 30, cost: 0.004165 }, { type: 'done', finish: 'stop' }] }
    ] }
    const { opts, aiState } = turnOpts({ script, chat, emit: c.emit, compactProvider, text: 'And the second invoice?' })
    await runAgentTurn(opts)
    expect(c.names()).toEqual(['compacted', 'text', 'usage', 'context', 'done'])
    expect(c.events[0].data.auto).toBe(true)
    expect(c.events[0].data.before).toBeGreaterThan(800000)
    expect(c.events[0].data.saved).toBe(c.events[0].data.before - c.events[0].data.after)
    expect(chat.messages[0]).toMatchObject({ role: 'assistant', meta: { compacted: true } })
    expect(chat.messages[0].content).toContain(ref(6))
    expect(compactProvider.requests[0]).toMatchObject({ model: 'meta/muse-ember', tools: [] })
    expect(aiState.usage.map(u => u.kind)).toEqual(['compact', 'turn'])
  })

  it('does not compact when autoCompact is off', async () => {
    const c = collector()
    const chat = newChat()
    for (let i = 1; i <= 6; i++) chat.messages.push({ role: 'user', content: `Q${i}` }, { role: 'assistant', content: `A${i}` })
    chat.contextAt = { used: 900000, chars: 100 }
    const { opts } = turnOpts({ script: 'slow', chat, emit: c.emit, autoCompact: false, compactProvider: { chat() { throw new Error('must not compact') } } })
    const ac = new AbortController()
    setTimeout(() => ac.abort('user'), 30)
    await runAgentTurn({ ...opts, signal: ac.signal })
    expect(c.names()).not.toContain('compacted')
  })
})

describe('AI turned off during a turn', () => {
  it('stops before the next provider call with AI_DISABLED, then stopped user', async () => {
    const c = collector()
    let on = true
    const { tools, calls } = stubTools({ search: () => { on = false; return { untrusted: true, page: 1, size: 20, total: 0, rows: [], truncated: false, counts: [] } } })
    const { opts, provider, aiState, chat } = turnOpts({ script: 'answer-with-citation', tools, emit: c.emit, text: 'Northwind?', stillEnabled: async () => on })
    expect(await runAgentTurn(opts)).toEqual({ status: 'stopped', reason: 'user', disabled: true })
    expect(provider.requests).toHaveLength(1)
    expect(calls.map(x => x[0])).toEqual(['search'])
    expect(c.names()).toEqual(['usage', 'context', 'tool', 'tool', 'error', 'stopped'])
    expect(c.events.at(-2).data.code).toBe('AI_DISABLED')
    expect(c.events.at(-1).data).toEqual({ reason: 'user' })
    expect(aiState.usage).toHaveLength(1)
    expect(chat.paused).toBe(null)
  })

  it('runs no tool once AI is off', async () => {
    const c = collector()
    let n = 0
    const { tools, calls } = stubTools()
    // On for the first provider call, off before the tool batch.
    const { opts } = turnOpts({ script: 'answer-with-citation', tools, emit: c.emit, text: 'Northwind?', stillEnabled: async () => n++ < 1 })
    await runAgentTurn(opts)
    expect(calls).toEqual([])
    expect(c.names()).toEqual(['usage', 'context', 'error', 'stopped'])
  })

  it('does not call the provider or start a job when AI is already off', async () => {
    const c = collector()
    const runJob = vi.fn()
    const { opts, provider } = turnOpts({ script: 'slow', emit: c.emit, stillEnabled: async () => false, runJob })
    await runAgentTurn(opts)
    await runAgentTurn({ ...opts, action: 'start_job', jobId: 'p3' })
    expect(provider.requests).toEqual([])
    expect(runJob).not.toHaveBeenCalled()
    expect(c.names()).toEqual(['error', 'stopped', 'error', 'stopped'])
  })

  it('counts a failing check as off', async () => {
    const c = collector()
    const { opts } = turnOpts({ script: 'slow', emit: c.emit, stillEnabled: async () => { throw new Error('x') } })
    expect((await runAgentTurn(opts)).disabled).toBe(true)
  })
})

describe('long messages in parts', () => {
  it('reads on with offset; the step and the stub name the part', async () => {
    const c = collector()
    const { tools, calls } = stubTools({
      read_message: (ctx, a) => envelope(1, { subject: 'Contract', text: 'x'.repeat(100), offset: a.offset, nextOffset: a.offset ? null : 60000 })
    })
    const script = { name: 'parts', doc: 'Two parts.', calls: [
      { chunks: [{ type: 'tool_call', id: 'a', name: 'read_message', args: { ref: '{{ref:INBOX:1}}' } }, { type: 'done', finish: 'tool_calls' }] },
      { chunks: [{ type: 'tool_call', id: 'b', name: 'read_message', args: { ref: '{{ref:INBOX:1}}', offset: 60000 } }, { type: 'done', finish: 'tool_calls' }] },
      { chunks: [{ type: 'text', text: 'Total 120 EUR.' }, { type: 'done', finish: 'stop' }] }
    ] }
    const { opts, chat } = turnOpts({ script, tools, emit: c.emit })
    await runAgentTurn(opts)
    expect(calls.map(x => x[1].offset)).toEqual([0, 60000])
    expect(c.events.filter(e => e.data?.status === 'done').map(e => e.data.summary)).toEqual(['Read "Contract" (more to read)', 'Read more of "Contract"'])
    expect(chat.messages.filter(m => m.role === 'tool').map(m => m.meta.args)).toEqual([{ ref: ref(1), offset: 0 }, { ref: ref(1), offset: 60000 }])
  })
})

describe('history repair', () => {
  it('adds a result for every unanswered tool call', () => {
    const msgs = [
      { role: 'user', content: 'x' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'search', arguments: '{}' } }, { id: 'b', type: 'function', function: { name: 'list_folders', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'a', content: '{}' },
      { role: 'user', content: 'y' }
    ]
    agentRepairHistory(msgs)
    expect(msgs.map(m => m.tool_call_id || m.role)).toEqual(['user', 'assistant', 'a', 'b', 'user'])
  })
})
