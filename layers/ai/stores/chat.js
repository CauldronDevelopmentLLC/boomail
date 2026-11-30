// The AI chat of this tab (plan #ai-ui, #ai-history). The chat itself lives
// in the server session and is saved on the server after each turn; this
// store keeps what the pane shows, so collapsing the pane or changing pages
// keeps the chat. Sign out clears it (core's onClear); the saved chats stay.
//
//   chat.attach({ api })     the pane passes this.$api once it is created
//   chat.chatId              this chat's id; New chat makes a new one
//   chat.items, status, context, usage, jobs   see lib/pane/timeline.js
//   chat.running / paused / stopped / busy
//   chat.model, chat.effort  this chat's pick ('' = the user's default)
//   chat.models, efforts     from GET /api/ai/models (loadModels)
//   chat.send(text, context) a new user message
//   chat.resume()            Continue after a pause
//   chat.stop()              Stop: POST /api/ai/chat/:id/stop
//   chat.abort()             Esc: closes the request (reason closed)
//   chat.newChat()           a new chatId; the old chat stays saved (a paused
//                            turn is stopped first)
//   chat.title               this chat's title (title event or the saved one)
//   chat.view                'chat' or 'history' (the saved chats list)
//   chat.history             { items, q, loading, error }: GET /api/ai/chats
//   chat.loadHistory(q)      list or search the saved chats
//   chat.open(id)            GET /api/ai/chat/:id and replay it
//   chat.deleteChat(id)      DELETE /api/ai/chat/:id
//   chat.deleteAllChats()    DELETE /api/ai/chats
//   chat.compact()           POST /api/ai/compact
//   chat.startJob(id, context), chat.cancelJob(id)   the job estimate card
//   chat.setCard(id, patch)  a proposal card's state and note
//   chat.loadRef(ref)        sender and date of a cited message (cached)
//   chat.toggleStep(item)    shows or hides a tool step's details: the query
//                            and the result, from GET /api/ai/chat/:id/step/:step
//                            on first open (item.expanded, item.details)

import { reactive } from 'vue'
import { onClear } from '#layers/core/stores/reset.js'
import { parseRef } from '#shared/ai-tools.js'
import { blankTimeline, applyEvent, push, replayLog } from '../lib/pane/timeline.js'
import { newChatId, senderName } from '../lib/pane/format.js'

// How many cited messages one chat looks up for their chips.
export const MAX_REF_LOOKUPS = 100

const MODEL_ID = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/

const blankHistory = () => ({ items: [], q: '', loading: false, error: '', opening: '' })

export function createChat() {
  let api = null
  let controller = null
  let localStop = ''
  let lookups = 0
  let historyReq = 0

  const chat = reactive({
    chatId: newChatId(),
    ...blankTimeline(),
    model: '',
    effort: '',
    models: [],
    efforts: [],
    modelsLoaded: false,
    compacting: false,
    refInfo: {},
    view: 'chat',
    history: blankHistory(),

    get running() { return chat.status === 'running' },
    get paused() { return chat.status === 'paused' },
    get stopped() { return chat.status === 'stopped' },
    get busy() { return chat.status === 'running' || chat.compacting },
    get modelInfo() { return chat.models.find(m => m.id === chat.model) || null },

    attach(env = {}) {
      if (env.api) api = env.api
    },

    // The model list for the picker. prefsAi: the user's prefs section ai.
    async loadModels(prefsAi = {}) {
      if (chat.modelsLoaded || !api) return
      try {
        const res = await api.ai.models()
        chat.models = res.models.filter(m => m.available)
        chat.efforts = [...res.efforts]
        chat.modelsLoaded = true
        if (!chat.model) {
          const pick = chat.models.find(m => m.id === prefsAi.model) || chat.models.find(m => m.default) || chat.models[0]
          chat.model = pick?.id || ''
        }
        if (!chat.effort) chat.effort = chat.efforts.includes(prefsAi.effort) ? prefsAi.effort : (chat.efforts.includes('medium') ? 'medium' : chat.efforts[0] || '')
      } catch {
        // No picker: the server uses the user's default model.
        chat.modelsLoaded = false
      }
    },

    async send(text, context) {
      const t = String(text || '').trim()
      if (!t || chat.busy) return false
      chat.turn += 1
      push(chat, { kind: 'user', text: t })
      return run({ action: 'send', text: t, context })
    },

    async resume() {
      if (!chat.paused) return false
      return run({ action: 'continue' })
    },

    async startJob(jobId, context) {
      if (chat.busy) return false
      chat.jobs[jobId] = { status: 'running', progress: null }
      chat.job = jobId
      chat.setCard(jobId, { state: 'busy' })
      chat.turn += 1
      return run({ action: 'start_job', jobId, context })
    },

    async cancelJob(jobId) {
      if (chat.job === jobId && chat.running) await chat.stop()
      if (chat.jobs[jobId]) chat.jobs[jobId].status = 'cancelled'
      chat.setCard(jobId, { state: 'cancelled' })
    },

    // Stop: a running turn gets stopped { reason: user } on its stream; a
    // paused one has no stream, so the pane notes it here.
    async stop() {
      if (chat.running) {
        try {
          await api.ai.stop({ id: chat.chatId })
        } catch {
          chat.abort('user')
        }
        return
      }
      if (chat.paused) {
        try {
          await api.ai.stop({ id: chat.chatId })
        } catch { /* the turn is gone already */ }
        applyEvent(chat, 'stopped', { reason: 'user' })
      }
    },

    // Esc: close the request. The server stops the turn with reason closed.
    abort(reason = 'closed') {
      if (!chat.running || !controller) return false
      localStop = reason
      controller.abort()
      return true
    },

    // The old chat stays saved on the server and in History. A running turn
    // stops as on Esc (the request closes); a paused one through the stop
    // route, so it does not wait in the session.
    async newChat() {
      const old = chat.chatId
      const wasPaused = chat.paused
      chat.abort('new_chat')
      Object.assign(chat, blankTimeline(), { chatId: newChatId(), refInfo: {}, compacting: false, view: 'chat' })
      lookups = 0
      if (wasPaused && api) {
        try {
          await api.ai.stop({ id: old })
        } catch { /* the turn is gone already */ }
      }
    },

    showHistory(on = true) {
      chat.view = on ? 'history' : 'chat'
      if (on) chat.loadHistory(chat.history.q)
    },

    // The saved chats, or those matching q. A newer call wins.
    async loadHistory(q = '') {
      if (!api) return false
      const n = ++historyReq
      chat.history.q = q
      chat.history.loading = true
      chat.history.error = ''
      try {
        const res = await api.ai.chats(q.trim() ? { q: q.trim() } : {})
        if (n !== historyReq) return false
        chat.history.items = res.chats
        return true
      } catch (err) {
        if (n !== historyReq) return false
        chat.history.error = err?.message || String(err)
        return false
      } finally {
        if (n === historyReq) chat.history.loading = false
      }
    },

    // Shows a saved chat: its timeline from the log, its title, model and
    // effort. The next send goes on in it (the server loads it).
    async open(id) {
      if (!api || chat.busy) return false
      if (id === chat.chatId) {
        chat.view = 'chat'
        return true
      }
      chat.history.opening = id
      chat.history.error = ''
      let res
      try {
        res = await api.ai.getChat({ id })
      } catch (err) {
        chat.history.error = err?.message || String(err)
        if (err?.code === 'NOT_FOUND') chat.history.items = chat.history.items.filter(c => c.id !== id)
        return false
      } finally {
        chat.history.opening = ''
      }
      if (chat.busy) return false
      const wasPaused = chat.paused ? chat.chatId : ''
      Object.assign(chat, blankTimeline(), { chatId: id, refInfo: {}, compacting: false })
      lookups = 0
      replayLog(chat, res.log, { paused: res.paused, jobs: res.jobs })
      chat.title = res.chat.title
      if (chat.models.some(m => m.id === res.chat.model)) chat.model = res.chat.model
      if (res.effort && chat.efforts.includes(res.effort)) chat.effort = res.effort
      chat.view = 'chat'
      if (wasPaused) {
        try { await api.ai.stop({ id: wasPaused }) } catch { /* gone */ }
      }
      return true
    },

    async deleteChat(id) {
      if (!api) return false
      await api.ai.remove({ id })
      chat.history.items = chat.history.items.filter(c => c.id !== id)
      if (id === chat.chatId) {
        chat.abort('new_chat')
        Object.assign(chat, blankTimeline(), { chatId: newChatId(), refInfo: {}, compacting: false })
        lookups = 0
      }
      return true
    },

    async deleteAllChats() {
      if (!api) return 0
      const res = await api.ai.removeChats()
      chat.history.items = []
      chat.abort('new_chat')
      Object.assign(chat, blankTimeline(), { chatId: newChatId(), refInfo: {}, compacting: false })
      lookups = 0
      return res.removed
    },

    async compact() {
      if (chat.busy || !api) return false
      chat.compacting = true
      const id = chat.chatId
      try {
        const res = await api.ai.compact({ chatId: id })
        if (chat.chatId !== id) return false
        push(chat, { kind: 'compacted', before: res.before, after: res.after, saved: res.saved, auto: false })
        chat.context = { ...res.context }
        return true
      } catch (err) {
        if (chat.chatId === id) push(chat, { kind: 'error', code: err?.code || 'INTERNAL', message: err?.message || String(err) })
        return false
      } finally {
        if (chat.chatId === id) chat.compacting = false
      }
    },

    async toggleStep(item) {
      if (!item || item.kind !== 'tool') return
      item.expanded = !item.expanded
      if (item.expanded) await chat.loadStep(item)
    },

    // item.details: { status: loading | ok | failed, data, error }. A loaded
    // step is kept; a failed one is asked for again on the next open.
    async loadStep(item) {
      if (!api || !item?.toolId || item.status === 'running') return null
      if (item.details && item.details.status !== 'failed') return item.details
      const id = chat.chatId
      // Tool call ids can repeat across turns: count the later steps with this id.
      const at = chat.items.indexOf(item)
      const back = chat.items.slice(at + 1).filter(i => i.kind === 'tool' && i.toolId === item.toolId).length
      item.details = { status: 'loading', data: null, error: '' }
      try {
        const data = await api.ai.getStep({ id, step: item.toolId }, { back })
        if (chat.chatId === id) item.details = { status: 'ok', data, error: '' }
      } catch (err) {
        if (chat.chatId === id) item.details = { status: 'failed', data: null, error: err?.message || String(err) }
      }
      return item.details
    },

    setCard(proposalId, patch) {
      const card = chat.items.find(i => i.kind === 'proposal' && i.proposal.id === proposalId)
      if (card) Object.assign(card, patch)
      return card || null
    },

    // Sender and date of a cited message, for its chip. refInfo[ref].status:
    //   noted    sender and date from a moves card, not checked yet
    //   loading  GET /api/message runs (it does not mark the message read)
    //   ok       the message is there with the ref's uidValidity
    //   gone     not found, or the folder's uidValidity changed: the ref
    //            now names another message or none
    //   failed   not looked up (cap) or the lookup failed; open() checks again
    noteRef(ref, from, date) {
      if (!chat.refInfo[ref]) chat.refInfo[ref] = { status: 'noted', from: senderName(from), date }
    },

    // force: look up even past the cap or after a failure (a click on the chip).
    async loadRef(ref, { force = false } = {}) {
      const have = chat.refInfo[ref]
      if (have && (have.status === 'ok' || have.status === 'gone' || have.status === 'loading')) return have
      // noted and failed are checked again only on a click.
      if (have && !force) return have
      const r = parseRef(ref)
      if (!r) {
        chat.refInfo[ref] = { status: 'gone', from: '', date: '' }
        return chat.refInfo[ref]
      }
      if (!api || (!force && lookups >= MAX_REF_LOOKUPS)) {
        chat.refInfo[ref] = { status: 'failed', from: have?.from || '', date: have?.date || '' }
        return chat.refInfo[ref]
      }
      const id = chat.chatId
      lookups += 1
      chat.refInfo[ref] = { status: 'loading', from: have?.from || '', date: have?.date || '' }
      let info
      try {
        const m = await api.mail.get({ folder: r.folder, uid: r.uid })
        info = m.uidValidity === r.uidValidity
          ? { status: 'ok', from: senderName(m.from), date: m.date }
          : { status: 'gone', from: '', date: '' }
      } catch (err) {
        info = err?.code === 'NOT_FOUND' ? { status: 'gone', from: '', date: '' } : { status: 'failed', from: have?.from || '', date: have?.date || '' }
      }
      if (chat.chatId !== id) return info
      chat.refInfo[ref] = info
      return info
    },

    // A ref is verified when a done event of this chat listed it: the agent
    // read that message. Other [[ref]]s may come from text in the mail.
    isVerified(ref) {
      return !!chat.knownRefs[ref]
    },

    reset() {
      chat.abort('signout')
      Object.assign(chat, blankTimeline(), {
        chatId: newChatId(), model: '', effort: '', models: [], efforts: [], modelsLoaded: false, compacting: false, refInfo: {},
        view: 'chat', history: blankHistory()
      })
      lookups = 0
      historyReq++
    }
  })

  async function run(body) {
    if (!api) throw new Error('chat.attach({ api }) first.')
    chat.status = 'running'
    chat.stopReason = ''
    localStop = ''
    // Events and errors of this request count only while this chat is the
    // one shown: New chat and sign out make a new chatId.
    const id = chat.chatId
    const mine = () => chat.chatId === id
    const req = { chatId: id, ...body }
    if (MODEL_ID.test(chat.model)) req.model = chat.model
    if (chat.effort && (!chat.modelInfo || chat.modelInfo.reasoning)) req.effort = chat.effort
    const ctl = new AbortController()
    controller = ctl
    // A stream stays open after done while the server names the chat (title
    // event); by then a newer request may run, and its status is its own.
    const latest = () => mine() && controller === ctl
    try {
      await api.ai.chat(req, { onEvent: (name, data) => { if (mine()) applyEvent(chat, name, data) }, signal: ctl.signal })
      if (latest() && chat.status === 'running') chat.status = 'idle'
    } catch (err) {
      if (latest() && chat.status === 'running') {
        if (ctl.signal.aborted || err?.name === 'AbortError') applyEvent(chat, 'stopped', { reason: localStop || 'closed' })
        else applyEvent(chat, 'error', { code: err?.code || 'INTERNAL', message: err?.message || String(err) })
      }
    } finally {
      if (controller === ctl) controller = null
      if (mine() && chat.job && chat.status !== 'running') chat.job = ''
    }
    return true
  }

  return chat
}

export const chat = createChat()

onClear(() => chat.reset())
