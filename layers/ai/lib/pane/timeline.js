// The chat timeline: what the pane shows, built from the chat stream events
// (CHAT_EVENTS in shared/api/ai.js). No Vue; the chat store keeps the state
// reactive and calls applyEvent() for each event.
//
// Items, in order:
//   { kind: 'user', id, turn, text }
//   { kind: 'answer', id, turn, text }            Markdown with [[ref]]
//   { kind: 'tool', id, turn, toolId, name, status, summary, progress }
//   { kind: 'proposal', id, turn, proposal, state, note }
//                     state: open, busy, done, cancelled; note: what happened
//   { kind: 'memory', id, turn, scope, key, op, section }
//   { kind: 'compacted', id, turn, before, after, saved, auto }
//   { kind: 'pause', id, turn, toolCalls }
//   { kind: 'stopped', id, turn, reason }
//   { kind: 'error', id, turn, code, message }
//   { kind: 'usage', id, turn, model, effort, promptTokens, completionTokens, cost, toolCalls, refs }
//
// state: { items, seq, turn, status, context, usage, jobs, job, title }
//   status: idle, running, paused, stopped, error
//   context: { used, limit, percent } or null
//   usage: this chat's sums { promptTokens, completionTokens, cost }
//   jobs: { [proposal id]: { status, progress } }; job: the running job's id
//   knownRefs: { [ref]: true } every ref a done event listed (the agent
//     read it); a [[ref]] outside it is unverified
//   title: the chat's title from a title event ('' until then)
// replayLog() rebuilds the state of a saved chat from its log.
// Events may come in any order within a turn (B1 sends usage and context
// right after each model call, before its tool steps).

export const STATUSES = Object.freeze(['idle', 'running', 'paused', 'stopped', 'error'])

export function blankTimeline() {
  return {
    items: [],
    seq: 0,
    turn: 0,
    status: 'idle',
    stopReason: '',
    context: null,
    usage: { promptTokens: 0, completionTokens: 0, cost: 0 },
    jobs: {},
    job: '',
    knownRefs: {},
    title: ''
  }
}

export function push(state, item) {
  state.seq += 1
  const it = { id: `i${state.seq}`, turn: state.turn, ...item }
  state.items.push(it)
  return it
}

const last = state => state.items[state.items.length - 1]

const findTool = (state, toolId) => {
  for (let i = state.items.length - 1; i >= 0; i--) {
    const it = state.items[i]
    if (it.turn !== state.turn) break
    if (it.kind === 'tool' && it.toolId === toolId) return it
  }
  return null
}

// Applies one stream event. Returns the item it added or changed, if any.
export function applyEvent(state, name, data) {
  switch (name) {
    case 'text': {
      const l = last(state)
      if (l && l.kind === 'answer' && l.turn === state.turn) {
        l.text += data.delta
        return l
      }
      return push(state, { kind: 'answer', text: data.delta })
    }
    case 'tool': {
      const progress = data.progress ? { ...data.progress } : null
      if (state.job && data.name === 'summarize_job' && progress) {
        const job = state.jobs[state.job]
        if (job) job.progress = progress
      }
      const t = findTool(state, data.id)
      if (t) {
        Object.assign(t, { name: data.name, status: data.status, summary: data.summary, progress: progress || t.progress })
        return t
      }
      return push(state, { kind: 'tool', toolId: data.id, name: data.name, status: data.status, summary: data.summary, progress })
    }
    case 'proposal':
      if (data.proposal.kind === 'job') state.jobs[data.proposal.id] = { status: 'open', progress: null }
      return push(state, { kind: 'proposal', proposal: data.proposal, state: 'open', note: '' })
    case 'memory':
      return push(state, { kind: 'memory', scope: data.scope, key: data.key, op: data.op, section: data.section })
    case 'usage':
      state.usage.promptTokens += data.promptTokens
      state.usage.completionTokens += data.completionTokens
      if (data.cost !== null) state.usage.cost += data.cost
      return null
    case 'context':
      state.context = { used: data.used, limit: data.limit, percent: data.percent }
      return null
    case 'compacted':
      return push(state, { kind: 'compacted', before: data.before, after: data.after, saved: data.saved, auto: data.auto })
    case 'pause':
      state.status = 'paused'
      return push(state, { kind: 'pause', toolCalls: data.toolCalls })
    case 'stopped':
      state.status = 'stopped'
      state.stopReason = data.reason
      endJob(state, 'stopped')
      return push(state, { kind: 'stopped', reason: data.reason })
    case 'done':
      state.status = 'idle'
      endJob(state, 'done')
      for (const r of data.refs) state.knownRefs[r] = true
      return push(state, { kind: 'usage', ...data, refs: [...data.refs] })
    case 'error':
      state.status = 'error'
      endJob(state, 'stopped')
      return push(state, { kind: 'error', code: data.code, message: data.message })
    case 'title':
      state.title = data.title
      return null
    default:
      return null
  }
}

// Rebuilds the timeline of a saved chat from its log (GET /api/ai/chat/:id,
// chatLogEntry): user entries start a turn as send does, job entries as
// Start on a job card does, the rest are stream events. Afterwards:
//   paused  true when the turn still waits in this session for Continue
//   jobs    the job estimates the server can still run; other open ones
//           become expired (Start would find nothing)
// A step still running when the turn ended shows as not finished (error).
export function replayLog(state, log, { paused = false, jobs = [] } = {}) {
  for (const { e, d } of log) {
    if (e === 'user') {
      state.turn += 1
      push(state, { kind: 'user', text: d.text })
    } else if (e === 'job') {
      state.turn += 1
      state.jobs[d.jobId] = { status: 'running', progress: null }
      state.job = d.jobId
      const card = state.items.find(i => i.kind === 'proposal' && i.proposal.id === d.jobId)
      if (card) card.state = 'busy'
    } else {
      applyEvent(state, e, d)
    }
  }
  endJob(state, 'stopped')
  const live = new Set(jobs)
  for (const [id, job] of Object.entries(state.jobs)) {
    if ((job.status === 'open' || job.status === 'stopped') && !live.has(id)) job.status = 'expired'
  }
  for (const it of state.items) {
    if (it.kind === 'tool' && it.status === 'running') it.status = 'error'
  }
  state.status = paused ? 'paused' : 'idle'
  state.stopReason = ''
  return state
}

export function endJob(state, status) {
  if (!state.job) return
  const job = state.jobs[state.job]
  if (job) job.status = status
  const card = state.items.find(i => i.kind === 'proposal' && i.proposal.id === state.job)
  if (card) card.state = status === 'done' ? 'done' : 'open'
  state.job = ''
}

// The last pause item, while the chat is paused (its Continue and Stop show).
export function openPause(state) {
  if (state.status !== 'paused') return null
  const l = [...state.items].reverse().find(i => i.kind === 'pause')
  return l || null
}
