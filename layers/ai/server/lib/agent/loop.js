// The agent loop (plan #ai-arch): one chat turn.
//
//   model call -> text deltas stream out, tool calls are collected
//   -> usage and context events -> each tool call: arguments checked with
//   checkToolArgs (bad ones go back to the model as a tool error), run with
//   a read-only ctx, the result checked against TOOLS[name].result and
//   given to the model with toolResultText (marked untrusted) -> again,
//   until the model answers without tools (done), the turn reaches
//   site.pauseAfterToolCalls tool calls (pause, kept in the chat for
//   continue), or the turn's signal aborts (stopped, with its reason).
//
// The loop knows no tool: it gets a name -> run map. A tool call the model
// makes always shows as a tool step (running, then done or error); an
// unknown tool name shows as name 'unknown' with an error, and nothing runs. Tools can send only proposal,
// memory, tool (progress) and usage events, and only reach mail through
// readOnlyMailStore. Nothing a tool or the model does can send, move or
// delete mail.
//
// Usage: the done event counts every provider call of the turn, also those
// a tool made through ctx.provider (a bulk job). usage.jsonl gets one 'turn'
// line with the loop's own calls; summarize_job writes its own 'job' line.

import { TOOLS, TOOL_NAMES, parseRef, checkToolArgs, toolResultText, toolsForModel, jobResult } from '#shared/ai-tools.js'
import { STOP_REASONS } from '#shared/api/ai.js'
import { check } from '#shared/schema.js'
import { BoomailError, isBoomailError } from '#shared/errors.js'
import { bindAiProvider } from '../providers/provider.js'
import { agentRunningSummary, agentDoneSummary } from './summaries.js'
import { agentRefsIn } from './refs.js'
import { agentCompact, agentContextEvent, agentEstimateContext, agentMessageChars, agentWire } from './compact.js'

export const DEFAULT_CONTEXT_LENGTH = 128000
const TOOL_EVENTS = new Set(['proposal', 'memory', 'tool', 'usage'])
const NOT_RUN = 'Not run: the turn was stopped.'
const TURNED_OFF = 'The assistant was turned off in Options › AI, so the turn stopped.'

// Thrown inside the loop when AI was turned off during the turn.
class TurnedOff extends Error {}

const cut = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
// Refs for Details: by folder, then uidValidity and uid.
function sortRefs(refs) {
  const key = r => parseRef(r) || { folder: r, uidValidity: 0, uid: 0 }
  return refs.sort((a, b) => {
    const x = key(a), y = key(b)
    return x.folder < y.folder ? -1 : x.folder > y.folder ? 1 : x.uidValidity - y.uidValidity || x.uid - y.uid
  })
}
const roundCost = c => (c === null ? null : Math.round(c * 1e8) / 1e8)
const addCost = (a, b) => (typeof b === 'number' ? (a || 0) + b : a)

function abortError(signal) {
  const e = new Error(`Aborted: ${signal?.reason}`)
  e.name = 'AbortError'
  return e
}

// Every assistant tool call gets a tool message, so the history stays a
// valid chat-completions conversation after a stop or an error.
export function agentRepairHistory(messages) {
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role !== 'assistant' || !m.tool_calls?.length) continue
    let j = i + 1
    const answered = new Set()
    while (j < messages.length && messages[j].role === 'tool') answered.add(messages[j++].tool_call_id)
    const missing = m.tool_calls.filter(c => !answered.has(c.id)).map(c => ({
      role: 'tool',
      tool_call_id: c.id,
      content: toolResultText(c.function.name, { error: { code: 'INTERNAL', message: NOT_RUN } }),
      meta: { name: c.function.name, args: null }
    }))
    messages.splice(j, 0, ...missing)
    i = j + missing.length - 1
  }
  return messages
}

function newState({ model, effort, system }) {
  return {
    model, effort, system,
    calls: 0, promptTokens: 0, completionTokens: 0, cost: null, // the loop's own calls
    tool: { promptTokens: 0, completionTokens: 0, cost: null }, // provider calls made by tools
    toolCalls: 0,
    refs: new Set(),
    pending: [],
    pauses: 0,
    saved: false
  }
}

// The args a compacted stub names, so the agent can read the same thing again:
// ref, folder, part (attachment) and offset (a later part of a long text).
const META_ARGS = { ref: 'string', folder: 'string', part: 'string', offset: 'number' }
const metaArgs = args => (args ? Object.fromEntries(Object.entries(META_ARGS).filter(([k, t]) => typeof args[k] === t).map(([k]) => [k, args[k]])) : null)

// A result whose own data says untrusted is marked untrusted too.
function resultText(name, value) {
  const text = toolResultText(name, value)
  if (value?.untrusted !== true || TOOLS[name]?.untrusted) return text
  const j = JSON.parse(text)
  j.untrusted = true
  return JSON.stringify(j)
}

const errorText = (name, code, message, field) => toolResultText(name, { error: { code, message, ...(field ? { field } : {}) } })

// Compacts a chat with the site's compact model and records its usage
// (kind 'compact'). Used by the compact route and by auto-compact.
export async function agentRunCompact({ chat, site, provider, key, signal, systemChars, limit, aiStore, log }) {
  const model = site.compactModel
  const effort = site.efforts?.includes('low') ? 'low' : site.efforts?.[0]
  const r = await agentCompact({ chat, systemChars, provider: bindAiProvider(provider, key, { signal }), model, effort, signal, limit })
  if (r.usage) {
    try {
      await aiStore.appendUsage({ kind: 'compact', model, promptTokens: r.usage.promptTokens, completionTokens: r.usage.completionTokens, cost: roundCost(r.usage.cost), toolCalls: 0 })
    } catch (e) { log?.(`ai: usage not saved (${e?.code || e?.name})`) }
  }
  return r
}

// opts:
//   chat          from the turn registry
//   action        'send' | 'continue' | 'start_job'
//   text          the user's message (send)
//   jobId         start_job
//   model, effort the chat's model and effort (send, start_job)
//   system        { text, version }: the filled system prompt (send, start_job)
//   site          the checked ai.json
//   autoCompact   prefs ai.autoCompact
//   provider      a Provider; key: the user's key
//   compactProvider  the provider for compaction (default provider)
//   tools         name -> run(ctx, args); runJob(ctx, jobId) -> jobResult
//   mailStore     read-only (readOnlyMailStore); aiStore; prefs(section); session { id, user }
//   emit          the stream's emit(name, data); signal: the turn's AbortSignal
//   contextLength async model -> number | null
//   stillEnabled  async () => boolean: AI still on for the user (useAiSite(event).enabled).
//                 Checked before each provider call and each tool batch; off
//                 -> error { AI_DISABLED } then stopped { reason: 'user' }
//   log           log(message): never gets content
// -> { status: 'done' | 'paused' | 'stopped', reason? }
export async function runAgentTurn(opts) {
  const { chat, action = 'send', site, provider, key, tools = {}, runJob, mailStore, aiStore, prefs, session, emit, signal, log = () => {} } = opts
  const compactProvider = opts.compactProvider || provider
  const contextLength = opts.contextLength || (async () => null)

  let state
  if (action === 'continue') {
    if (!chat.paused) throw new BoomailError('NOT_FOUND', 'Nothing is paused in this chat.')
    state = chat.paused.state
    chat.paused = null
    state.pauses++
  } else {
    if (chat.paused) {
      const p = chat.paused
      chat.paused = null
      p.settle('user')
    }
    agentRepairHistory(chat.messages)
    state = newState({ model: opts.model, effort: opts.effort, system: opts.system })
  }
  log(`ai: turn ${action}, prompt v${state.system.version}, model ${state.model}, effort ${state.effort}`)

  const limitFor = () => site.pauseAfterToolCalls * (state.pauses + 1)
  const limitOf = async model => {
    try { return (await contextLength(model)) || DEFAULT_CONTEXT_LENGTH } catch { return DEFAULT_CONTEXT_LENGTH }
  }

  async function saveUsage() {
    if (state.saved || !state.calls) return
    state.saved = true
    try {
      await aiStore.appendUsage({
        kind: 'turn', model: state.model, promptTokens: state.promptTokens, completionTokens: state.completionTokens,
        cost: roundCost(state.cost), toolCalls: state.toolCalls
      })
    } catch (e) { log(`ai: usage not saved (${e?.code || e?.name})`) }
  }

  // Ends a paused turn (Stop, a new send, New chat or the session's end).
  function settle(_reason) {
    for (const c of state.pending) {
      chat.messages.push({ role: 'tool', tool_call_id: c.id, content: errorText(c.name, 'INTERNAL', NOT_RUN), meta: { name: c.name, args: null } })
    }
    state.pending = []
    return saveUsage()
  }

  // ctx.provider for tools: key bound, its usage counted for the done
  // event, the refs in what it sends noted.
  const boundForTools = bindAiProvider(provider, key, { model: state.model, effort: state.effort, signal }, c => {
    state.tool.promptTokens += c.promptTokens
    state.tool.completionTokens += c.completionTokens
    state.tool.cost = addCost(state.tool.cost, c.cost)
  })
  const toolProvider = {
    id: boundForTools.id,
    listModels: boundForTools.listModels,
    chat(o = {}) {
      for (const m of o.messages || []) for (const r of agentRefsIn(m.content)) state.refs.add(r)
      return boundForTools.chat(o)
    }
  }

  function toolCtx(callId) {
    return {
      mailStore,
      aiStore,
      provider: toolProvider,
      session: { id: session.id, user: session.user },
      emit(name, data) {
        if (!TOOL_EVENTS.has(name)) throw new Error(`A tool may not send ${name} events.`)
        return emit(name, data)
      },
      signal,
      prefs,
      site,
      chat: { id: chat.id, model: state.model, effort: state.effort, jobs: chat.jobs },
      callId
    }
  }

  const pushTool = (call, args, content) => chat.messages.push({ role: 'tool', tool_call_id: call.id, content, meta: { name: call.name, args: metaArgs(args) } })

  async function runTool(call) {
    state.toolCalls++
    const { name } = call
    if (!Object.hasOwn(TOOLS, name)) {
      // The user sees the step as "unknown"; the model hears the name it used.
      emit('tool', { id: call.id, name: 'unknown', status: 'running', summary: 'Calling a tool that does not exist' })
      emit('tool', { id: call.id, name: 'unknown', status: 'error', summary: 'There is no such tool. Nothing ran.' })
      pushTool(call, null, errorText(name, 'BAD_REQUEST', `There is no tool named ${cut(String(name), 100)}. Use only the tools you were given.`))
      return
    }
    const step = (status, summary) => emit('tool', { id: call.id, name, status, summary: cut(summary, 500) })
    const parsed = checkToolArgs(name, call.arguments)
    step('running', agentRunningSummary(name, parsed.ok ? parsed.value : {}))
    if (!parsed.ok) {
      const e = parsed.errors[0]
      const message = e.path ? `${e.path}: ${e.message}` : e.message
      step('error', message)
      pushTool(call, null, errorText(name, 'BAD_REQUEST', message, e.path || undefined))
      return
    }
    const args = parsed.value
    const run = tools[name]
    if (typeof run !== 'function') {
      step('error', 'This tool is not available.')
      pushTool(call, args, errorText(name, 'NOT_FOUND', 'This tool is not available on this server.'))
      return
    }
    let raw
    try {
      raw = await run(toolCtx(call.id), args)
    } catch (e) {
      if (signal.aborted) throw abortError(signal)
      const be = isBoomailError(e) ? e : null
      if (!be) log(`ai: tool ${name} failed (${e?.name || 'error'})`)
      const message = be ? (be.field ? `${be.field}: ${be.message}` : be.message) : 'The tool failed.'
      step('error', message)
      pushTool(call, args, errorText(name, be?.code || 'INTERNAL', be?.message || message, be?.field))
      return
    }
    if (signal.aborted) throw abortError(signal)
    const r = check(TOOLS[name].result, raw)
    if (!r.ok) {
      log(`ai: tool ${name} returned a bad result at ${r.errors.slice(0, 3).map(e => e.path || '(root)').join(', ')}`)
      step('error', 'The tool gave a bad result.')
      pushTool(call, args, errorText(name, 'INTERNAL', 'The tool gave a bad result.'))
      return
    }
    const content = resultText(name, r.value)
    for (const ref of agentRefsIn(content)) state.refs.add(ref)
    step('done', agentDoneSummary(name, args, r.value))
    pushTool(call, args, content)
  }

  // Throws TurnedOff when the user turned AI off (or removed the key).
  async function checkOn() {
    if (typeof opts.stillEnabled !== 'function') return
    let on
    try { on = await opts.stillEnabled() } catch { on = false }
    if (!on) throw new TurnedOff()
  }

  // Runs pending tool calls. 'pause' when the turn reached its limit.
  async function runPending() {
    if (state.pending.length && state.toolCalls < limitFor()) await checkOn()
    while (state.pending.length) {
      if (signal.aborted) throw abortError(signal)
      if (state.toolCalls >= limitFor()) return 'pause'
      await runTool(state.pending.shift())
    }
    return null
  }

  async function maybeCompact() {
    if (!(typeof opts.autoCompact === 'boolean' ? opts.autoCompact : prefsAutoCompact())) return
    const limit = await limitOf(state.model)
    const systemChars = state.system.text.length
    if (agentEstimateContext(chat, systemChars) <= site.autoCompactAt * limit) return
    const r = await agentRunCompact({ chat, site, provider: compactProvider, key, signal, systemChars, limit, aiStore, log })
    if (r.saved > 0) emit('compacted', { before: r.before, after: r.after, saved: r.saved, auto: true })
  }
  function prefsAutoCompact() {
    try { return prefs('ai').autoCompact !== false } catch { return true }
  }

  // One model call. Returns its tool calls.
  async function callModel() {
    const offered = TOOL_NAMES.filter(n => typeof tools[n] === 'function')
    const messages = [{ role: 'system', content: state.system.text }, ...agentWire(chat.messages)]
    const chars = agentMessageChars(messages)
    let text = '', usage = null, finish = null
    const calls = []
    try {
      for await (const c of provider.chat({
        key, model: state.model, effort: state.effort, messages,
        tools: offered.length ? toolsForModel(offered) : undefined, signal
      })) {
        if (c.type === 'text' && c.text) {
          text += c.text
          emit('text', { delta: c.text })
        } else if (c.type === 'tool_call') calls.push(c)
        else if (c.type === 'usage') usage = c
        else if (c.type === 'done') finish = c.finish
      }
    } catch (e) {
      if (text) chat.messages.push({ role: 'assistant', content: text })
      if (signal.aborted) throw abortError(signal)
      if (e?.name === 'AbortError') throw new BoomailError('AI_PROVIDER', 'The AI provider did not answer.')
      throw e
    }
    if (signal.aborted) {
      if (text) chat.messages.push({ role: 'assistant', content: text })
      throw abortError(signal)
    }
    state.calls++
    const u = usage || { promptTokens: 0, completionTokens: 0, cost: null }
    state.promptTokens += u.promptTokens
    state.completionTokens += u.completionTokens
    state.cost = addCost(state.cost, u.cost)
    emit('usage', { model: state.model, promptTokens: u.promptTokens, completionTokens: u.completionTokens, cost: roundCost(u.cost) })
    const context = agentContextEvent(u.promptTokens, await limitOf(state.model))
    chat.context = context
    chat.contextAt = u.promptTokens ? { used: u.promptTokens, chars } : null
    emit('context', context)
    const assistant = { role: 'assistant', content: text || null }
    if (calls.length) assistant.tool_calls = calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } }))
    chat.messages.push(assistant)
    if (finish === 'error') throw new BoomailError('AI_PROVIDER', 'The AI provider failed. Try again later.')
    return calls
  }

  // start_job: the user clicked Start on a job estimate. The job's result
  // reaches the model as the summarize_job tool result of this turn.
  async function startJob() {
    const jobId = opts.jobId
    if (!jobId) throw new BoomailError('BAD_REQUEST', 'start_job needs a jobId.', { field: 'jobId' })
    if (typeof runJob !== 'function') throw new BoomailError('INTERNAL', 'Bulk jobs are not set up on this server.')
    const mark = chat.messages.length
    const id = `job_${jobId}`
    chat.messages.push(
      { role: 'user', content: `(The user clicked Start on the summary job ${jobId}.)` },
      { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'summarize_job', arguments: JSON.stringify({ jobId }) } }] }
    )
    state.toolCalls++
    let raw
    try {
      raw = await runJob(toolCtx(id), jobId)
    } catch (e) {
      if (signal.aborted) throw abortError(signal)
      chat.messages.splice(mark)
      throw e
    }
    const r = check(jobResult, raw)
    if (!r.ok) {
      chat.messages.splice(mark)
      log(`ai: the job returned a bad result at ${r.errors.slice(0, 3).map(e => e.path || '(root)').join(', ')}`)
      throw new BoomailError('INTERNAL', 'The job gave a bad result.')
    }
    const content = resultText('summarize_job', r.value)
    for (const ref of agentRefsIn(content)) state.refs.add(ref)
    chat.messages.push({ role: 'tool', tool_call_id: id, content, meta: { name: 'summarize_job', args: null } })
  }

  function pause() {
    chat.paused = { state, settle }
    emit('pause', { toolCalls: state.toolCalls })
    return { status: 'paused' }
  }

  async function finish() {
    const total = (a, b) => a + b
    emit('done', {
      model: state.model,
      effort: state.effort,
      promptTokens: total(state.promptTokens, state.tool.promptTokens),
      completionTokens: total(state.completionTokens, state.tool.completionTokens),
      cost: roundCost(state.cost === null && state.tool.cost === null ? null : (state.cost || 0) + (state.tool.cost || 0)),
      toolCalls: state.toolCalls,
      refs: sortRefs([...state.refs]).slice(0, 5000)
    })
    await saveUsage()
    return { status: 'done' }
  }

  try {
    if (action === 'send') {
      chat.messages.push({ role: 'user', content: opts.text })
    } else if (action === 'start_job') {
      await checkOn()
      await startJob()
    }
    for (;;) {
      // At the limit, pause before the model call the tool results would start.
      if ((await runPending()) === 'pause' || state.toolCalls >= limitFor()) return pause()
      await checkOn()
      await maybeCompact()
      const calls = await callModel()
      if (!calls.length) return await finish()
      state.pending = [...calls]
    }
  } catch (e) {
    agentRepairHistory(chat.messages)
    if (e instanceof TurnedOff && !signal.aborted) {
      emit('error', { code: 'AI_DISABLED', message: TURNED_OFF })
      emit('stopped', { reason: 'user' })
      await saveUsage()
      return { status: 'stopped', reason: 'user', disabled: true }
    }
    if (signal.aborted) {
      const reason = STOP_REASONS.includes(signal.reason) ? signal.reason : 'closed'
      emit('stopped', { reason })
      await saveUsage()
      return { status: 'stopped', reason }
    }
    await saveUsage()
    throw e
  }
}
