// The turn registry: chats in server memory, per session, and the one
// running turn (or compaction) per user.
//
//   sessions  session id -> { user, chats: Map(chatId -> chat), off }
//   running   user -> { sessionId, chatId, kind, ac, done }
//
// A chat is { id, messages, jobs, paused, context, contextAt, provider,
// script, usedAt } plus what saved.js keeps: { log, title, titleAuto,
// createdAt, savedAt, effort, turns, titleTries }. A session keeps at most
// MAX_CHATS chats; a new one drops the oldest idle chat (not running).
// messages are the OpenAI messages after the system prompt, each maybe with
// a meta field the provider never sees. Sign out, expiry or a restart
// forgets every chat in memory (onSessionEnd); the saved copies in the
// user's ai/chats/ stay (saved.js), and a send loads them again.
//
// Every turn has one AbortController. Its reason is the stopped reason
// (STOP_REASONS): 'closed' (the request closed), 'user' (stop route),
// 'new_chat' (remove route), 'signout', 'expired', 'restart' (onSessionEnd).

import { BoomailError } from '#shared/errors.js'

export const MAX_CHATS = 10

const sessions = new Map()
const running = new Map()

function newChat(id) {
  return {
    id,
    messages: [],
    jobs: new Map(), // summarize_job estimates (B3 keeps them on ctx.chat.jobs)
    paused: null, // a turn waiting for continue: { state, settle(reason) }
    context: null, // the last context event
    contextAt: null, // { used, chars }: prompt tokens and message characters at the last call
    provider: null,
    script: null,
    usedAt: Date.now(),
    log: [], // what the pane showed (saved.js agentRecord)
    title: '',
    titleAuto: false,
    titleTries: 0,
    createdAt: null,
    savedAt: null, // updatedAt of the saved copy this chat holds
    effort: null,
    turns: 0
  }
}

// The chat of this session, made when create is true. watch is
// onSessionEnd: the first chat of a session registers one hook that stops
// its turns and forgets its chats.
export function agentChat(session, chatId, { create = false, watch } = {}) {
  let s = sessions.get(session.id)
  if (!s) {
    if (!create) return null
    s = { user: session.user, chats: new Map(), off: null }
    sessions.set(session.id, s)
    if (typeof watch === 'function') s.off = watch(session, reason => agentEndSession(session.id, reason))
  }
  let chat = s.chats.get(chatId)
  if (!chat && create) {
    dropIdle(session, s)
    s.chats.set(chatId, chat = newChat(chatId))
  }
  if (chat && create) chat.usedAt = Date.now()
  return chat || null
}

// Makes room for one more chat: drops the least recently used chats that
// no turn is running in.
function dropIdle(session, s) {
  const busy = running.get(session.user)
  const idle = [...s.chats.values()]
    .filter(c => !(busy && busy.sessionId === session.id && busy.chatId === c.id))
    .sort((a, b) => a.usedAt - b.usedAt)
  while (s.chats.size >= MAX_CHATS && idle.length) {
    const c = idle.shift()
    settlePaused(c, 'new_chat')
    s.chats.delete(c.id)
  }
}

// Starts a turn ('turn') or a compaction ('compact') for the user, or
// throws AI_TURN_RUNNING. Returns the entry: { ac, signal, track(promise), end() }.
export function agentBeginTurn(session, chatId, kind = 'turn') {
  if (running.has(session.user)) {
    throw new BoomailError('AI_TURN_RUNNING', kind === 'compact' ? 'Wait for the running turn to finish.' : 'A turn is already running. Wait for it or stop it.')
  }
  const ac = new AbortController()
  const entry = {
    sessionId: session.id,
    chatId,
    kind,
    ac,
    signal: ac.signal,
    done: Promise.resolve(),
    track(p) { entry.done = Promise.resolve(p).catch(() => {}); return p },
    end() { if (running.get(session.user) === entry) running.delete(session.user) }
  }
  running.set(session.user, entry)
  return entry
}

export function agentRunningTurn(user) {
  return running.get(user) || null
}

function settlePaused(chat, reason) {
  const p = chat.paused
  if (!p) return false
  chat.paused = null
  p.settle?.(reason)
  return true
}

// Stop route: stops the running or paused turn of this chat.
export function agentStopChat(session, chatId, reason = 'user') {
  const r = running.get(session.user)
  if (r && r.sessionId === session.id && r.chatId === chatId) {
    if (!r.ac.signal.aborted) r.ac.abort(reason)
    return 'running'
  }
  const chat = agentChat(session, chatId)
  return chat && settlePaused(chat, reason) ? 'paused' : 'none'
}

// Stops everything of one user, in every session and chat, as Stop does:
// the running turn or compaction is aborted with reason (its stream gets
// stopped { reason }), and every paused turn is settled. Chats and their
// history stay. user is the lowercase login (session.user).
// -> { running: 'turn' | 'compact' | null, paused: number of paused turns ended }
export function agentStopUser(user, reason = 'user') {
  const r = running.get(user)
  let stopped = null
  if (r && !r.ac.signal.aborted) {
    r.ac.abort(reason)
    stopped = r.kind
  }
  let paused = 0
  for (const s of sessions.values()) {
    if (s.user !== user) continue
    for (const chat of s.chats.values()) if (settlePaused(chat, reason)) paused++
  }
  return { running: stopped, paused }
}

// New chat: stop any turn (new_chat) and forget the history.
export function agentForgetChat(session, chatId) {
  agentStopChat(session, chatId, 'new_chat')
  sessions.get(session.id)?.chats.delete(chatId)
}

// Delete: stop and forget one chat (chatId) or all chats (null) of the user
// in every session, so no session saves a deleted chat again.
export function agentForgetUserChats(user, chatId = null, reason = 'new_chat') {
  const r = running.get(user)
  if (r && (chatId === null || r.chatId === chatId) && !r.ac.signal.aborted) r.ac.abort(reason)
  for (const s of sessions.values()) {
    if (s.user !== user) continue
    for (const c of [...s.chats.values()]) {
      if (chatId !== null && c.id !== chatId) continue
      settlePaused(c, reason)
      c.deleted = true
      s.chats.delete(c.id)
    }
  }
}

// The user's running turn or compaction has ended (tests and deletes).
export function agentTurnDone(user) {
  return running.get(user)?.done || Promise.resolve()
}

// onSessionEnd: stop the session's turns with the reason and forget its chats.
export function agentEndSession(sessionId, reason) {
  for (const r of running.values()) {
    if (r.sessionId === sessionId && !r.ac.signal.aborted) r.ac.abort(reason)
  }
  const s = sessions.get(sessionId)
  if (!s) return
  for (const chat of s.chats.values()) settlePaused(chat, reason)
  sessions.delete(sessionId)
}

// Resolves when no turn runs (tests).
export async function agentTurnsIdle() {
  while (running.size) {
    await Promise.all([...running.values()].map(r => r.done))
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

// Forgets everything (tests).
export function agentResetTurns() {
  for (const r of running.values()) if (!r.ac.signal.aborted) r.ac.abort('restart')
  for (const s of sessions.values()) s.off?.()
  running.clear()
  sessions.clear()
}
