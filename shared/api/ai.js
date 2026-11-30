// The AI assistant's routes (layer ai, phase 4, plan #ai). Every route
// answers AI_DISABLED when ai.json turns AI off for the site (except DELETE
// /api/ai/key, so a user can always remove a key). When only the user has AI
// off, the key, memory, models and usage routes still work: Options › AI
// uses them to turn it on. The chat routes need it on.
//
// Chat. A chat lives in the server session's memory, keyed by chatId (made
// by the pane, a new one for New chat), and is saved in the user's
// ai/chats/ after each turn (useAiStore writeChat; user, 2026-11-27: kept
// until deleted, not encrypted). A send to a chat the session does not hold
// loads it from there, so a saved chat goes on where it stopped. One turn
// runs per user at a time. POST /api/ai/chat answers text/event-stream: one event per frame,
//   event: <name>
//   data: <JSON that matches CHAT_EVENTS[name]>
// with routes written with defineStreamRoute (shared/server-helpers.js).
// action picks what the request does:
//   send       a new user message (text, context). A paused turn of this
//              chat ends first, as if the user pressed Stop.
//   continue   resume a turn that paused after pauseAfterToolCalls tool
//              calls. NOT_FOUND when nothing is paused.
//   start_job  run a summarize_job estimate the user accepted (jobId).
// A stream ends after done, stopped or error. A pause event ends the stream
// too; the turn waits in the session for continue, a stop or a new send.
// POST /api/ai/chat/:id/stop stops the running or paused turn: an open
// stream gets stopped { reason: 'user' }. Closing the request (the pane's
// Esc aborts the fetch) stops it with reason 'closed'.
// DELETE /api/ai/chat/:id deletes a chat: it stops any turn (new_chat),
// forgets it in every session of the user and deletes the saved copy. New
// chat in the pane only starts a new chatId; the old chat stays saved.
// GET /api/ai/chats lists or searches the saved chats; GET /api/ai/chat/:id
// gives one back as its log, which the pane replays to show it again.
//
// Titles: after a turn, a chat without one gets a title from the site's
// compact model (usage kind 'title'), sent as a title event before the
// stream ends. Until then the title is the start of the first question.

import * as s from '../schema.js'
import { endpoint, id, isoDate } from './common.js'
import { ERROR_CODES } from '../errors.js'
import { context, emptyContext } from '../page-context.js'
import { proposal, TOOL_NAMES, ref } from '../ai-tools.js'
import { EFFORTS, modelId } from '../ai-site.js'
import { MEMORY_SCOPES, memoryKey, monthId, usageSummary, chatSummary, chatTitle, MAX_CHAT_SEARCH } from '../ai-store.js'

export const STOP_REASONS = Object.freeze(['closed', 'new_chat', 'signout', 'expired', 'restart', 'user', 'error'])

const count = s.number({ int: true, min: 0 })
const cost = s.nullable(s.number({ min: 0 })) // USD; null when the provider did not say

// The chat stream events, in the order a turn usually sends them.
export const CHAT_EVENTS = Object.freeze({
  // A piece of the assistant's answer (Markdown with [[ref]] citations).
  // Deltas of one answer follow each other; a tool step ends an answer.
  text: s.object({ delta: s.string({ min: 1, max: 100000 }) }),
  // A tool step: "Searched INBOX: 42 matches". running, then done or error
  // with the same id. progress: a bulk job's batches.
  tool: s.object({
    id: s.string({ min: 1, max: 200 }),
    name: s.oneOf([...TOOL_NAMES, 'unknown']), // unknown: the model called a tool that does not exist
    status: s.oneOf(['running', 'done', 'error']),
    summary: s.string({ max: 500 }),
    progress: s.optional(s.object({ done: count, total: count }))
  }),
  // A card: draft, moves or job estimate (shared/ai-tools.js).
  proposal: s.object({ proposal }),
  // The agent changed a memory file ("Memory updated").
  memory: s.object({
    scope: s.oneOf(['user', 'address', 'domain']),
    key: s.nullable(memoryKey),
    op: s.oneOf(['append', 'replace_section', 'remove_section']),
    section: s.string({ min: 1, max: 100 })
  }),
  // One provider call's tokens and cost.
  usage: s.object({ model: modelId, promptTokens: count, completionTokens: count, cost }),
  // How full the model's context is after a call: used of limit tokens.
  context: s.object({ used: count, limit: s.number({ int: true, min: 1 }), percent: s.number({ min: 0, max: 1000 }) }),
  // Old messages were summarized (Compact button or autoCompact at 80%).
  compacted: s.object({ before: count, after: count, saved: count, auto: s.boolean() }),
  // pauseAfterToolCalls tool calls in this turn: Continue or Stop.
  pause: s.object({ toolCalls: count }),
  stopped: s.object({ reason: s.oneOf(STOP_REASONS) }),
  // The turn finished. The pane shows these under Details: the refs that
  // went to the provider, the model, the tokens and the cost.
  done: s.object({
    model: modelId,
    effort: s.oneOf(EFFORTS),
    promptTokens: count,
    completionTokens: count,
    cost,
    toolCalls: count,
    refs: s.array(ref, { max: 5000 })
  }),
  error: s.object({ code: s.oneOf(ERROR_CODES), message: s.string({ max: 2000 }) }),
  // The chat's title, made after its first answer. May come after done.
  title: s.object({ title: chatTitle })
})

export const CHAT_EVENT_NAMES = Object.freeze(Object.keys(CHAT_EVENTS))

// One entry of a saved chat's log: a stream event as the pane got it (text
// deltas of one answer joined), or what the user did:
//   { e: 'user', d: { text } }   a message the user sent
//   { e: 'job', d: { jobId } }   the user clicked Start on a job estimate
export const CHAT_LOG_USER = Object.freeze(['user', 'job'])
export const chatLogEntry = s.union(
  s.object({ e: s.oneOf(['user']), d: s.object({ text: s.string({ min: 1, max: 20000 }) }) }),
  s.object({ e: s.oneOf(['job']), d: s.object({ jobId: id }) }),
  ...CHAT_EVENT_NAMES.filter(n => n !== 'title').map(n => s.object({
    e: s.oneOf([n]),
    d: n === 'text' ? s.object({ delta: s.string({ min: 1, max: 4000000 }) }) : CHAT_EVENTS[n]
  }))
)

export const chat = endpoint({
  id: 'ai.chat', method: 'POST', path: '/api/ai/chat', layer: 'ai',
  doc: 'Run one chat turn and stream its steps (text/event-stream, CHAT_EVENTS). action send needs text; ' +
    'continue resumes a paused turn; start_job runs an accepted job estimate. AI_TURN_RUNNING when a turn already runs.',
  body: s.object({
    chatId: id,
    action: s.optional(s.oneOf(['send', 'continue', 'start_job']), 'send'),
    text: s.optional(s.string({ min: 1, max: 20000 })), // send only
    context: s.optional(context, emptyContext), // the page context chips the user kept
    jobId: s.optional(id), // start_job only: the job proposal's id
    model: s.optional(modelId), // this chat's pick; default prefs ai.model, then the site default
    effort: s.optional(s.oneOf(EFFORTS))
  }),
  responseType: 'sse',
  events: CHAT_EVENTS
})

export const stop = endpoint({
  id: 'ai.stop', method: 'POST', path: '/api/ai/chat/:id/stop', layer: 'ai',
  doc: 'Stop the running or paused turn of a chat (Stop on a pause, Esc). Its open stream gets stopped with reason user. ' +
    'Returns what was stopped; none when nothing ran.',
  params: s.object({ id }),
  response: s.object({ stopped: s.oneOf(['running', 'paused', 'none']) })
})

export const remove = endpoint({
  id: 'ai.remove', method: 'DELETE', path: '/api/ai/chat/:id', layer: 'ai',
  doc: 'Delete a chat: stop any turn of it (reason new_chat), forget it in every session of the user and delete the saved copy. Returns 204.',
  params: s.object({ id }),
  responseType: 'none'
})

export const savedChat = s.object({ ...chatSummary.shape, snippet: s.optional(s.string({ max: 400 })) })

export const chats = endpoint({
  id: 'ai.chats', method: 'GET', path: '/api/ai/chats', layer: 'ai',
  doc: 'The saved chats, newest first. With q, only those whose title or text has every word of q ' +
    '(case and accents ignored; "quotes" keep a phrase), each with a snippet, at most 200.',
  query: s.object({ q: s.optional(s.string({ max: MAX_CHAT_SEARCH }), '') }),
  response: s.object({ chats: s.array(savedChat, { max: 100000 }) })
})

export const getChat = endpoint({
  id: 'ai.getChat', method: 'GET', path: '/api/ai/chat/:id', layer: 'ai',
  doc: 'One saved chat, to show it again: its summary and its log (chatLogEntry), which the pane replays. ' +
    'paused: the turn waits for Continue in this session. jobs: the job estimates Start can still run. NOT_FOUND when not saved.',
  params: s.object({ id }),
  response: s.object({
    chat: chatSummary,
    effort: s.nullable(s.oneOf(EFFORTS)),
    log: s.array(chatLogEntry, { max: 1000000 }),
    paused: s.boolean(),
    jobs: s.array(id, { max: 100 })
  })
})

// What GET /api/ai/chat/:id/step/:step says about a step's result:
//   ok         result is the tool's result (pretty JSON)
//   error      the tool failed or refused; result is the error
//   truncated  the result was over the size cap; result is its start
//   removed    compaction replaced the result with a stub
//   missing    there is no result (the turn stopped while it ran)
export const STEP_STATES = Object.freeze(['ok', 'error', 'truncated', 'removed', 'missing'])

export const getStep = endpoint({
  id: 'ai.getStep', method: 'GET', path: '/api/ai/chat/:id/step/:step', layer: 'ai',
  doc: 'One tool step of a chat, for its details in the pane: the arguments the agent called the tool with and what it got back, ' +
    'both as pretty JSON text, from the chat in the session or the saved copy. step is the tool event id; back picks an ' +
    'earlier call with the same id (0: the last). NOT_FOUND once compaction summarized the step away.',
  params: s.object({ id, step: s.string({ min: 1, max: 200 }) }),
  query: s.object({ back: s.optional(s.number({ int: true, min: 0, max: 100000, coerce: true }), 0) }),
  response: s.object({
    id: s.string({ min: 1, max: 200 }),
    name: s.string({ max: 200 }),
    args: s.nullable(s.string({ max: 1000000 })),
    result: s.nullable(s.string({ max: 1000000 })),
    state: s.oneOf(STEP_STATES)
  })
})

export const removeChats = endpoint({
  id: 'ai.removeChats', method: 'DELETE', path: '/api/ai/chats', layer: 'ai',
  doc: 'Delete every saved chat of the user, after stopping any turn (reason new_chat). Returns how many were deleted.',
  response: s.object({ removed: count })
})

export const compact = endpoint({
  id: 'ai.compact', method: 'POST', path: '/api/ai/compact', layer: 'ai',
  doc: 'Summarize all but the last 4 exchanges of a chat with the compact model. AI_TURN_RUNNING while a turn runs.',
  body: s.object({ chatId: id }),
  response: s.object({
    before: count,
    after: count,
    saved: count,
    context: CHAT_EVENTS.context
  })
})

// The key, as the browser may see it: never the key itself.
export const keyInfo = s.object({
  set: s.boolean(),
  last4: s.nullable(s.string({ min: 4, max: 4 })),
  updatedAt: s.nullable(isoDate),
  // From the provider's key check, when known.
  label: s.optional(s.nullable(s.string({ max: 200 }))),
  limit: s.optional(s.nullable(s.number({ min: 0 }))), // USD; null: no limit
  usage: s.optional(s.nullable(s.number({ min: 0 }))), // USD spent on the key
  // The provider check just now: ok, refused (bad key) or failed (unreachable).
  check: s.optional(s.oneOf(['ok', 'refused', 'failed']))
})

export const getKey = endpoint({
  id: 'ai.getKey', method: 'GET', path: '/api/ai/key', layer: 'ai',
  doc: 'Whether a key is saved, and its last 4 characters.',
  response: keyInfo
})

export const putKey = endpoint({
  id: 'ai.putKey', method: 'PUT', path: '/api/ai/key', layer: 'ai',
  doc: 'Check the key with the provider, then save it encrypted (AI_KEY_INVALID when refused). Returns the key info, never the key.',
  body: s.object({ key: s.string({ min: 8, max: 500, pattern: /^\S+$/ }) }),
  response: keyInfo
})

export const removeKey = endpoint({
  id: 'ai.removeKey', method: 'DELETE', path: '/api/ai/key', layer: 'ai',
  doc: 'Remove the saved key. Returns 204.',
  responseType: 'none'
})

export const model = s.object({
  id: modelId,
  label: s.string({ min: 1, max: 40 }), // the site label: Fast, Balanced, Best
  name: s.string({ max: 200 }), // the provider's name for it
  default: s.boolean(),
  available: s.boolean(), // the key can use it with tools and data_collection deny
  contextLength: s.nullable(s.number({ int: true, min: 1 })),
  priceIn: s.nullable(s.number({ min: 0 })), // USD per 1M prompt tokens
  priceOut: s.nullable(s.number({ min: 0 })), // USD per 1M completion tokens
  reasoning: s.boolean() // takes an effort
})

export const models = endpoint({
  id: 'ai.models', method: 'GET', path: '/api/ai/models', layer: 'ai',
  doc: 'The site models with live names, prices and context lengths from the provider, and the efforts. Without a key, available is false.',
  response: s.object({
    models: s.array(model, { max: 20 }),
    efforts: s.array(s.oneOf(EFFORTS), { min: 1 }),
    // The user's pick left the site or the key cannot use it: the default is used.
    notice: s.nullable(s.oneOf(['model_gone', 'model_unavailable']))
  })
})

const scope = s.oneOf(Object.keys(MEMORY_SCOPES))

export const memoryDoc = s.object({
  scope,
  key: s.nullable(memoryKey),
  text: s.string(),
  size: count, // bytes
  max: count, // the cap for this scope, bytes
  updatedAt: s.nullable(isoDate)
})

export const getMemory = endpoint({
  id: 'ai.getMemory', method: 'GET', path: '/api/ai/memory', layer: 'ai',
  doc: 'One memory file: user (memory.md), instructions (instructions.md), address or domain (needs key). Empty text when missing.',
  query: s.object({ scope, key: s.optional(memoryKey) }),
  response: memoryDoc
})

export const putMemory = endpoint({
  id: 'ai.putMemory', method: 'PUT', path: '/api/ai/memory', layer: 'ai',
  doc: 'Replace one memory file. Empty text deletes an address or domain file. TOO_LARGE over the cap (32 KB memory, 8 KB others).',
  body: s.object({ scope, key: s.optional(memoryKey), text: s.string({ max: 32768 }) }),
  response: memoryDoc
})

export const listMemory = endpoint({
  id: 'ai.listMemory', method: 'GET', path: '/api/ai/memory/list', layer: 'ai',
  doc: 'Every memory file: user, instructions, and one per address and domain.',
  response: s.object({
    files: s.array(s.object({ scope, key: s.nullable(memoryKey), size: count, updatedAt: s.nullable(isoDate) }), { max: 10000 })
  })
})

export const usage = endpoint({
  id: 'ai.usage', method: 'GET', path: '/api/ai/usage', layer: 'ai',
  doc: 'Tokens and cost for one month (YYYY-MM, default this month in UTC), from usage.jsonl.',
  query: s.object({ month: s.optional(monthId) }),
  response: usageSummary
})
