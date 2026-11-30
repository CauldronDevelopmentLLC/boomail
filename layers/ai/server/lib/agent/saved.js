// Saved chats (plan #ai-history): every chat is written to the user's
// ai/chats/ after each turn and compaction (useAiStore writeChat), and kept
// until the user deletes it (user, 2026-11-27: no expiry, not encrypted).
//
// What is saved, as the store's opaque data:
//   messages     the model history (what the next call sends after the
//                system prompt), so a recalled chat goes on where it stopped
//   log          what the pane showed (chatLogEntry in shared/api/ai.js):
//                stream events, text deltas of one answer joined, a tool
//                step's running and done as one entry, and the user's
//                messages and job starts. GET /api/ai/chat/:id returns it and
//                the pane replays it.
//   jobs         the pending summarize_job estimates (they expire as before)
//   context, contextAt, systemChars, model, effort, script (fake only), turns
// Not saved: a paused turn (its loop state lives in the session only; a
// recalled chat that paused can take a new message), the provider, card
// states (Accept on a moves card checks every message again).
//
// The searchable text (store's chats/<id>.txt) is what a person reads: the
// questions, the answers without citation markers, and draft proposals.

import { cleanChatTitle } from '#shared/ai-store.js'
import { agentChat } from './turns.js'

export const MAX_LOG_ENTRIES = 50000
const CITE = /\[\[[^\]\n]{1,1100}\]\]/g

// Adds a stream event (or 'user' / 'job') to the chat's log.
export function agentRecord(chat, name, data) {
  if (!chat || name === 'title') return
  const log = chat.log || (chat.log = [])
  const last = log[log.length - 1]
  if (name === 'text') {
    if (last?.e === 'text') {
      last.d = { delta: last.d.delta + data.delta }
      return
    }
  } else if (name === 'tool') {
    // running, progress and done of one step: one entry, in this turn.
    for (let i = log.length - 1; i >= 0; i--) {
      const x = log[i]
      if (x.e === 'user' || x.e === 'job') break
      if (x.e === 'tool' && x.d.id === data.id) {
        x.d = { ...structuredClone(data), ...(data.progress || !x.d.progress ? {} : { progress: x.d.progress }) }
        return
      }
    }
  } else if (name === 'context') {
    // Only the last context counts; keep one per turn.
    if (last?.e === 'context') {
      last.d = structuredClone(data)
      return
    }
  }
  if (log.length >= MAX_LOG_ENTRIES) return
  log.push({ e: name, d: structuredClone(data) })
}

// The start of the first question: the title until the agent makes one.
export function agentFirstQuestion(chat) {
  const u = (chat.log || []).find(x => x.e === 'user')
  return cleanChatTitle(u?.d.text || '')
}

// The first question and the first answer, for the title call.
export function agentFirstExchange(chat, max = 2000) {
  const log = chat.log || []
  const i = log.findIndex(x => x.e === 'user')
  if (i < 0) return null
  let answer = ''
  for (let j = i + 1; j < log.length && log[j].e !== 'user'; j++) {
    if (log[j].e === 'text') answer += log[j].d.delta
  }
  return { question: log[i].d.text.slice(0, max), answer: answer.replace(CITE, '').slice(0, max) }
}

// The text search looks in.
export function agentChatText(chat) {
  const out = []
  for (const x of chat.log || []) {
    if (x.e === 'user') out.push(x.d.text)
    else if (x.e === 'text') out.push(x.d.delta.replace(CITE, ''))
    else if (x.e === 'proposal' && x.d.proposal.kind === 'draft') {
      const p = x.d.proposal
      out.push([p.subject, ...p.to, ...p.cc, p.body].filter(Boolean).join('\n'))
    } else if (x.e === 'proposal' && x.d.proposal.kind === 'moves') {
      out.push(x.d.proposal.moves.map(m => `${m.subject} ${m.target}`).join('\n'))
    }
  }
  return out.join('\n\n')
}

function chatData(chat) {
  return {
    messages: chat.messages,
    log: chat.log || [],
    jobs: [...(chat.jobs || new Map())],
    context: chat.context ?? null,
    contextAt: chat.contextAt ?? null,
    systemChars: chat.systemChars || 0,
    model: chat.model || '',
    effort: chat.effort || null,
    script: chat.script || null,
    turns: chat.turns || 0
  }
}

// Puts a saved chat ({ ...chatSummary, data }) into a chat of the registry.
export function agentRestoreChat(chat, saved) {
  const d = saved.data || {}
  chat.messages = Array.isArray(d.messages) ? d.messages : []
  chat.log = Array.isArray(d.log) ? d.log : []
  chat.jobs = new Map(Array.isArray(d.jobs) ? d.jobs.filter(e => Array.isArray(e) && e.length === 2) : [])
  chat.context = d.context ?? null
  chat.contextAt = d.contextAt ?? null
  chat.systemChars = d.systemChars || 0
  chat.model = d.model || saved.model || ''
  chat.effort = d.effort || null
  chat.script = d.script || null
  chat.turns = d.turns || saved.turns || 0
  chat.title = saved.title
  chat.titleAuto = saved.titleAuto
  chat.createdAt = saved.createdAt
  chat.savedAt = saved.updatedAt
  chat.paused = null
  chat.provider = null // a new provider; the fake plays its script again
  return chat
}

// The chat for a request: the session's copy, unless another session saved
// a newer one; else the saved copy; else a new chat (create) or null.
// A store that cannot be read leaves the session's copy (or a new chat).
export async function agentOpenChat({ session, aiStore, chatId, create = true, watch, log = () => {} }) {
  let c = agentChat(session, chatId)
  if (c?.paused) return c
  let info
  try {
    info = await aiStore.chatInfo(chatId)
  } catch (e) {
    log(`ai: saved chat not read (${e?.code || e?.name})`)
    return c || (create ? agentChat(session, chatId, { create: true, watch }) : null)
  }
  if (c && (!info || (c.savedAt && info.updatedAt <= c.savedAt) || (!c.savedAt && c.messages.length))) {
    if (create) agentChat(session, chatId, { create: true, watch }) // marks it used
    return c
  }
  if (!info) return create ? agentChat(session, chatId, { create: true, watch }) : null
  let saved = null
  try {
    saved = await aiStore.readChat(chatId)
  } catch (e) {
    log(`ai: saved chat not read (${e?.code || e?.name})`)
  }
  if (!saved) return c || (create ? agentChat(session, chatId, { create: true, watch }) : null)
  c = agentChat(session, chatId, { create: true, watch })
  return agentRestoreChat(c, saved)
}

// Writes the chat. Never throws: a chat that cannot be saved stays in the
// session, and the log says why (no content).
export async function agentSaveChat({ chat, aiStore, log = () => {} }) {
  if (!chat || chat.deleted || !(chat.log || []).some(x => x.e === 'user' || x.e === 'job')) return null
  try {
    const info = await aiStore.writeChat(chat.id, {
      title: chat.titleAuto ? chat.title : agentFirstQuestion(chat),
      createdAt: chat.createdAt || undefined,
      model: chat.model || '',
      turns: chat.turns || 0,
      text: agentChatText(chat),
      data: chatData(chat)
    })
    if (chat.deleted) return null
    chat.savedAt = info.updatedAt
    chat.createdAt = info.createdAt
    chat.title = info.title
    chat.titleAuto = info.titleAuto
    return info
  } catch (e) {
    log(`ai: chat not saved (${e?.code || e?.name})`)
    return null
  }
}
