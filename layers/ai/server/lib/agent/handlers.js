// The agent routes' work: chat (stream), stop, compact, a tool step's
// details, and the saved chats: list (and search), get, remove and removeAll. The route files only
// wrap these with defineStreamRoute or defineApiRoute. createAgentHandlers(deps) lets tests inject stub tools,
// a config and providers; the defaults are the real ones.
//
// Core's request helpers (useAiSite, useMailStore, usePrefs, useAiStore,
// onSessionEnd, useRuntimeConfig) are Nitro globals; tests get the stubs
// from test/setup.js and #test/contract.js. Everything else is imported.

import { pickModel } from '#shared/ai-site.js'
import { readOnlyMailStore } from '#shared/ai-tools.js'
import { chatLogEntry } from '#shared/api/ai.js'
import { check } from '#shared/schema.js'
import { BoomailError, isBoomailError } from '#shared/errors.js'
import { createAiProvider } from '../providers/provider.js'
import { agentTools, agentJobRunner } from '../tools/index.js'
import { loadSystemPrompt, fillSystemPrompt } from '../../prompt/prompt.js'
import { agentPromptValues } from './context.js'
import { agentSite } from './site.js'
import { DEFAULT_CONTEXT_LENGTH, runAgentTurn, agentRunCompact } from './loop.js'
import { agentChat, agentBeginTurn, agentStopChat, agentForgetUserChats, agentTurnDone } from './turns.js'
import { agentRecord, agentOpenChat, agentSaveChat } from './saved.js'
import { agentNeedsTitle, agentTitleChat } from './title.js'
import { agentStepDetails } from './steps.js'
import { JOB_TTL_MS } from '../tools/act/jobs.js'

// With the fake provider, a send that starts with "[fake:<script>] " plays
// that script in a new chat (dev and e2e). Ignored with a real provider.
const FAKE_MARK = /^\[fake:([a-z0-9-]{1,100})\]\s*/
const MODELS_TIMEOUT_MS = 10000
const MAX_SEARCH_RESULTS = 200

const runtimeAi = () => useRuntimeConfig()?.ai || {}

// deps (all optional):
//   tools, runJob   the tool map and the job runner (default: tools/index.js)
//   config()        the run-time config's ai section
//   provider(purpose, { chat, config, site, uidValidity })  'chat' or 'compact'
//   loadPrompt()    { version, template } (prompt/prompt.js)
//   log(message)    never gets content
//   now()
//   titles          false: no title calls (default true)
export function createAgentHandlers(deps = {}) {
  const d = {
    tools: deps.tools ?? agentTools,
    runJob: deps.runJob !== undefined ? deps.runJob : agentJobRunner,
    config: deps.config ?? runtimeAi,
    loadPrompt: deps.loadPrompt ?? loadSystemPrompt,
    log: deps.log ?? (m => console.info(m)),
    now: deps.now ?? (() => new Date()),
    titles: deps.titles !== false,
    provider: deps.provider ?? ((purpose, { chat, config, site, uidValidity }) => createAiProvider(config, {
      site,
      uidValidity,
      script: purpose === 'chat' ? chat.script || undefined : purpose // 'compact' or 'title'
    }))
  }

  // Cheap re-check during a turn: site on, user on, key saved.
  function stillEnabled(event) {
    const s = useAiSite(event)
    return !!(s?.site && s.enabled)
  }

  // AI on for the site and the user, with a key.
  async function prepare(event) {
    const config = d.config() || {}
    const { site, enabled } = agentSite(event)
    const prefs = section => structuredClone(usePrefs(event, section).get())
    const ai = prefs('ai')
    if (!enabled && !ai.enabled) throw new BoomailError('AI_DISABLED', 'Turn on the assistant in Options › AI.')
    const aiStore = useAiStore(event)
    const key = enabled ? await aiStore.getKey() : null
    if (!key) throw new BoomailError('AI_KEY_MISSING', 'Add your OpenRouter key in Options › AI.')
    return { config, site, prefs, ai, aiStore, key }
  }

  function providers(chat, env, mailStore) {
    const uidValidity = async folder => (await mailStore.status(folder)).uidValidity
    if (!chat.provider) chat.provider = d.provider('chat', { chat, ...env, uidValidity })
    return {
      provider: chat.provider,
      // The fake plays its compact script afresh for each compaction.
      compact: () => (env.config.provider === 'fake' || deps.provider ? d.provider('compact', { chat, ...env, uidValidity }) : chat.provider)
    }
  }

  // model -> context length from the provider's list, cached per chat once
  // it worked. Bounded by the turn's signal and a 10 s timeout.
  function contextLength(chat, key, signal) {
    return async model => {
      if (!chat.modelList) {
        const timeout = AbortSignal.timeout(MODELS_TIMEOUT_MS)
        try {
          chat.modelList = await chat.provider.listModels(key, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
        } catch {
          return null
        }
      }
      return chat.modelList.find(x => x.id === model)?.contextLength || null
    }
  }

  // A title for a chat that has none, sent as a title event while the
  // stream is still open. After the turn's lock, so the user can go on.
  async function title(c, env, mailStore, emit) {
    if (!d.titles || !agentNeedsTitle(c)) return
    const uidValidity = async folder => (await mailStore.status(folder)).uidValidity
    let provider
    try {
      provider = d.provider('title', { chat: c, ...env, uidValidity })
    } catch (e) {
      d.log(`ai: no title (${e?.code || e?.name})`)
      return
    }
    const t = await agentTitleChat({ chat: c, site: env.site, provider, key: env.key, aiStore: env.aiStore, log: d.log })
    if (t) emit('title', { title: t })
  }

  async function chat({ event, session, body, emit, signal }) {
    let env
    try {
      env = await prepare(event)
    } catch (e) {
      // AI was turned off (or the key removed) while a turn waited for
      // Continue: refuse, and end the paused turn as Stop would.
      if (body.action === 'continue') agentStopChat(session, body.chatId, 'user')
      throw e
    }
    const { site, prefs, ai, aiStore, key, config } = env
    const action = body.action || 'send'
    let text = body.text
    if (action === 'send' && !text) throw new BoomailError('BAD_REQUEST', 'Write a message.', { field: 'text' })
    const mailStore = readOnlyMailStore(useMailStore(event))
    // The lock first: a refused request leaves no chat behind.
    const turn = agentBeginTurn(session, body.chatId, 'turn')
    const onClose = () => { if (!turn.signal.aborted) turn.ac.abort('closed') }
    signal.addEventListener('abort', onClose, { once: true })
    if (signal.aborted) onClose()

    let c = null
    const work = (async () => {
      try {
        c = await agentOpenChat({ session, aiStore, chatId: body.chatId, watch: onSessionEnd, log: d.log })
        if (action === 'send' && config.provider === 'fake') {
          const m = FAKE_MARK.exec(text)
          if (m) {
            if (!c.provider) c.script = m[1]
            text = text.slice(m[0].length) || m[1]
          }
        }
        if (action === 'send') agentRecord(c, 'user', { text })
        if (action === 'start_job' && body.jobId) agentRecord(c, 'job', { jobId: body.jobId })
        if (action !== 'continue') c.turns = (c.turns || 0) + 1
        const wanted = body.effort || ai.effort
        const model = pickModel(site, body.model || ai.model)
        const effort = site.efforts.includes(wanted) ? wanted : site.efforts[0]
        let system
        if (action !== 'continue') {
          const prompt = await d.loadPrompt()
          const values = await agentPromptValues({ session, prefs, aiStore, mailStore, context: body.context, now: d.now() })
          system = { version: prompt.version, text: fillSystemPrompt(prompt.template, values) }
          c.systemChars = system.text.length
          c.model = model
          c.effort = effort
        }
        const p = providers(c, env, mailStore)
        const chatRef = c
        return await runAgentTurn({
          chat: c, action, text, jobId: body.jobId, model, effort, system, site,
          autoCompact: ai.autoCompact,
          provider: p.provider,
          compactProvider: { id: 'compact', listModels: () => [], chat: o => p.compact().chat(o) },
          key, tools: d.tools, runJob: d.runJob,
          mailStore, aiStore, prefs,
          session: { id: session.id, user: session.user },
          emit: (name, data) => { agentRecord(chatRef, name, data); return emit(name, data) },
          signal: turn.signal,
          contextLength: contextLength(c, key, turn.signal),
          stillEnabled: () => stillEnabled(event),
          log: d.log
        })
      } catch (e) {
        // defineStreamRoute sends a thrown error as an error event; the
        // saved log keeps it too.
        if (c && !turn.signal.aborted) {
          agentRecord(c, 'error', isBoomailError(e) ? { code: e.code, message: String(e.message).slice(0, 2000) } : { code: 'INTERNAL', message: 'Something went wrong.' })
        }
        throw e
      } finally {
        signal.removeEventListener('abort', onClose)
        // Saved before the lock ends, so the next turn starts from it.
        if (c) await agentSaveChat({ chat: c, aiStore, log: d.log })
        turn.end()
      }
    })()
    turn.track(work)
    const result = await work
    if (result?.status === 'done' && !signal.aborted) await title(c, env, mailStore, emit)
    return result
  }

  // Stop and New chat need only the session: a user who just turned AI off
  // can still stop their turn.
  async function stop({ session, params }) {
    return { stopped: agentStopChat(session, params.id, 'user') }
  }

  // Delete works whatever the AI settings are: a user can always remove
  // what was saved.
  async function remove({ event, session, params }) {
    agentForgetUserChats(session.user, params.id, 'new_chat')
    await agentTurnDone(session.user)
    await useAiStore(event).removeChat(params.id)
    return null
  }

  async function removeAll({ event, session }) {
    agentForgetUserChats(session.user, null, 'new_chat')
    await agentTurnDone(session.user)
    return { removed: await useAiStore(event).removeAllChats() }
  }

  async function list({ event, query }) {
    agentSite(event)
    const aiStore = useAiStore(event)
    const q = String(query?.q || '').trim()
    if (!q) return { chats: await aiStore.listChats() }
    return { chats: await aiStore.searchChats(q, { limit: MAX_SEARCH_RESULTS }) }
  }

  async function get({ event, session, params }) {
    agentSite(event)
    const saved = await useAiStore(event).readChat(params.id)
    if (!saved) throw new BoomailError('NOT_FOUND', 'This chat is not saved.')
    const data = saved.data || {}
    const summary = { ...saved }
    delete summary.data
    const now = d.now().getTime()
    const jobs = (Array.isArray(data.jobs) ? data.jobs : [])
      .filter(e => Array.isArray(e) && typeof e[0] === 'string' && now - (e[1]?.at || 0) <= JOB_TTL_MS)
      .map(e => e[0])
      .slice(-100)
    const log = (Array.isArray(data.log) ? data.log : []).map(x => check(chatLogEntry, x)).filter(r => r.ok).map(r => r.value)
    const mem = agentChat(session, params.id)
    return {
      chat: summary,
      effort: typeof data.effort === 'string' ? data.effort : null,
      log,
      paused: !!mem?.paused,
      jobs
    }
  }

  // A tool step's arguments and result: from the session's copy of the
  // chat, else the saved one (another session, or after a restart).
  async function step({ event, session, params, query }) {
    agentSite(event)
    const back = query?.back || 0
    const mem = agentChat(session, params.id)
    let d = mem ? agentStepDetails(mem.messages, params.step, back) : null
    if (!d) {
      const saved = await useAiStore(event).readChat(params.id)
      d = saved ? agentStepDetails(saved.data?.messages, params.step, back) : null
    }
    if (!d) throw new BoomailError('NOT_FOUND', 'The details of this step are gone: compaction summarized them.')
    return d
  }

  async function compact({ event, session, body }) {
    const env = await prepare(event)
    const c = await agentOpenChat({ session, aiStore: env.aiStore, chatId: body.chatId, create: false, watch: onSessionEnd, log: d.log })
    if (!c) throw new BoomailError('NOT_FOUND', 'There is no such chat. Start a new one.')
    const turn = agentBeginTurn(session, body.chatId, 'compact')
    const work = (async () => {
      try {
        const mailStore = readOnlyMailStore(useMailStore(event))
        const p = providers(c, env, mailStore)
        const model = c.paused?.state.model || c.model || pickModel(env.site, env.ai.model)
        const limit = (await contextLength(c, env.key, turn.signal)(model)) || DEFAULT_CONTEXT_LENGTH
        const r = await agentRunCompact({
          chat: c, site: env.site, provider: p.compact(), key: env.key, signal: turn.signal,
          systemChars: c.systemChars || 0, limit, aiStore: env.aiStore, log: d.log
        })
        agentRecord(c, 'compacted', { before: r.before, after: r.after, saved: r.saved, auto: false })
        agentRecord(c, 'context', r.context)
        await agentSaveChat({ chat: c, aiStore: env.aiStore, log: d.log })
        return { before: r.before, after: r.after, saved: r.saved, context: r.context }
      } catch (e) {
        if (turn.signal.aborted) throw new BoomailError('NOT_FOUND', 'The chat ended.')
        throw e
      } finally {
        turn.end()
      }
    })()
    turn.track(work)
    return work
  }

  return { chat, stop, remove, removeAll, list, get, step, compact }
}

export const agentHandlers = createAgentHandlers()
