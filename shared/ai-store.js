// The AI store contract: useAiStore(event) from core (4.C), for the session's
// user. Files live in /var/lib/boomail/users/<address>/ai/ (plan #ai-storage):
//   key.enc               the provider key, AES-256-GCM {v, iv, tag, data}, 0600
//   memory.md             scope user, at most 32 KB
//   instructions.md       scope instructions, at most 8 KB
//   contacts/<address>.md scope address, at most 8 KB each
//   domains/<domain>.md   scope domain, at most 8 KB each
//   usage.jsonl           one usageLine per turn, compaction, job or title (counts only, no content)
//   chats/<id>.json       a saved chat: { v, data } (the AI layer's own JSON), plain text
//   chats/<id>.meta.json  its chatSummary
//   chats/<id>.txt        its searchable text (what the pane shows: questions, answers, drafts)
// Saved chats are kept until the user deletes them: no expiry, no count cap,
// not encrypted (user, 2026-11-27). Writes use a temp file and an atomic
// rename, like prefs. Core owns the crypto and the file layout; no AI code
// touches either.
//
//   const ai = useAiStore(event)
//   await ai.getKey()             -> string | null   plaintext; server only, never log or send it
//   await ai.keyInfo()            -> { set, last4, updatedAt }
//   await ai.setKey(key)          -> keyInfo         encrypts and saves; check it with the provider first
//   await ai.removeKey()
//   await ai.read(scope, key?)    -> { scope, key, text, size, max, updatedAt }   '' when missing
//   await ai.write(scope, key?, text) -> the same, after the write. TOO_LARGE
//                                 (field text) over the cap. Empty text deletes
//                                 an address or domain file.
//   await ai.list()               -> [{ scope, key, size, updatedAt }]  user and instructions always listed
//   await ai.appendUsage(line)    line: usageLine (time is filled when missing)
//   await ai.readUsage(month)     -> usageLine[] for 'YYYY-MM' (UTC), oldest first
//
// Saved chats (id: chatId, letters, digits, _ and -):
//   await ai.listChats()          -> chatSummary[], newest first
//   await ai.searchChats(q, { limit = 50 }) -> [{ ...chatSummary, snippet }], newest
//                                 first: every word of q (searchTerms) is in the
//                                 title or the text, case and accents ignored
//   await ai.chatInfo(id)         -> chatSummary | null
//   await ai.readChat(id)         -> { ...chatSummary, data } | null
//   await ai.writeChat(id, { title, createdAt?, model, turns, text, data })
//                                 -> chatSummary. A title set by setChatTitle
//                                 (titleAuto) is kept. TOO_LARGE over MAX_CHAT_BYTES.
//   await ai.setChatTitle(id, title) -> chatSummary with titleAuto, or null when
//                                 the chat is not saved (deleted meanwhile)
//   await ai.removeChat(id)       -> true when it was saved
//   await ai.removeAllChats()     -> how many were removed
// scope and key go through memoryFile(), so a bad key is BAD_REQUEST
// (field key) before any file is touched.
//
// Tests: createServerStubs().useAiStore is an in-memory version with the same
// checks (shared/server-helpers.js).

import * as s from './schema.js'
import { isoDate } from './api/common.js'
import { BoomailError } from './errors.js'

export const MEMORY_SCOPES = Object.freeze({
  user: Object.freeze({ file: 'memory.md', max: 32768 }),
  instructions: Object.freeze({ file: 'instructions.md', max: 8192 }),
  address: Object.freeze({ dir: 'contacts', max: 8192 }),
  domain: Object.freeze({ dir: 'domains', max: 8192 })
})

export const memoryKey = s.string({ min: 1, max: 254 })
export const monthId = s.string({ pattern: /^\d{4}-(0[1-9]|1[0-2])$/ })

const ADDRESS = /^[a-z0-9!#$%&'*+=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+=?^_`{|}~-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

const bad = (field, message) => new BoomailError('BAD_REQUEST', message, { field })

// The file of one memory scope, relative to the user's ai/ directory.
// Strict: the key must already be lowercase, with no "/", no leading dot.
export function memoryFile(scope, key) {
  const def = MEMORY_SCOPES[scope]
  if (!def) throw bad('scope', 'Unknown memory scope.')
  if (def.file) {
    if (key !== undefined && key !== null && key !== '') throw bad('key', 'This scope has no key.')
    return def.file
  }
  const k = typeof key === 'string' ? key : ''
  const ok = k.length <= 254 && !k.startsWith('.') && !k.includes('/') && k === k.toLowerCase() &&
    (scope === 'address' ? ADDRESS.test(k) : DOMAIN.test(k) && k.length <= 253)
  if (!ok) throw bad('key', scope === 'address' ? 'Must be a lowercase email address.' : 'Must be a lowercase domain.')
  return `${def.dir}/${k}.md`
}

// Throws TOO_LARGE (field text) when text is over the scope's cap in UTF-8 bytes.
export function checkMemoryText(scope, text) {
  const def = MEMORY_SCOPES[scope]
  if (!def) throw bad('scope', 'Unknown memory scope.')
  if (typeof text !== 'string') throw bad('text', 'Must be text.')
  const size = new TextEncoder().encode(text).length
  if (size > def.max) throw new BoomailError('TOO_LARGE', `Memory is limited to ${def.max / 1024} KB.`, { field: 'text' })
  return size
}

// The last 4 characters of a key, the only part the browser sees.
export const last4 = key => (typeof key === 'string' && key.length >= 8 ? key.slice(-4) : null)

export const USAGE_KINDS = Object.freeze(['turn', 'compact', 'job', 'title'])

const count = s.number({ int: true, min: 0 })

// One line of usage.jsonl.
export const usageLine = s.object({
  time: isoDate,
  kind: s.optional(s.oneOf(USAGE_KINDS), 'turn'),
  model: s.string({ min: 1, max: 200 }),
  promptTokens: count,
  completionTokens: count,
  cost: s.nullable(s.number({ min: 0 })), // USD; null when the provider did not say
  toolCalls: s.optional(count, 0)
})

const totals = {
  turns: count,
  promptTokens: count,
  completionTokens: count,
  cost: s.number({ min: 0 }), // USD; lines without a cost count as 0
  toolCalls: count
}

// GET /api/ai/usage.
export const usageSummary = s.object({
  month: monthId,
  ...totals,
  byModel: s.array(s.object({ model: s.string({ min: 1, max: 200 }), ...totals }), { max: 100 })
})

// The current month, 'YYYY-MM' in UTC.
export const currentMonth = (now = new Date()) => now.toISOString().slice(0, 7)

// Sums usage lines into a usageSummary. turns counts kind 'turn' lines.
export function summarizeUsage(lines, month) {
  const zero = () => ({ turns: 0, promptTokens: 0, completionTokens: 0, cost: 0, toolCalls: 0 })
  const all = zero()
  const by = new Map()
  for (const l of lines) {
    for (const t of [all, by.get(l.model) || by.set(l.model, zero()).get(l.model)]) {
      if ((l.kind || 'turn') === 'turn') t.turns++
      t.promptTokens += l.promptTokens
      t.completionTokens += l.completionTokens
      t.cost += l.cost || 0
      t.toolCalls += l.toolCalls || 0
    }
  }
  return { month, ...all, byModel: [...by].map(([model, t]) => ({ model, ...t })) }
}

// ---------------------------------------------------------------------------
// Saved chats

export const CHATS_DIR = 'chats'
// data and text of one chat together, in UTF-8 bytes. Compaction keeps a
// chat's messages near the model's context, so only a very long chat with
// auto-compact off gets here.
export const MAX_CHAT_BYTES = 16 * 1024 * 1024
export const MAX_CHAT_TITLE = 120
export const MAX_CHAT_SEARCH = 200 // characters of a search
export const SNIPPET_CHARS = 160

export const chatId = s.string({ min: 1, max: 128, pattern: /^[A-Za-z0-9_-]+$/ })
export const chatTitle = s.string({ max: MAX_CHAT_TITLE })

export const chatSummary = s.object({
  id: chatId,
  title: chatTitle, // the agent's title (titleAuto), else the start of the first question
  titleAuto: s.boolean(),
  createdAt: isoDate,
  updatedAt: isoDate,
  turns: count,
  model: s.string({ max: 200 }),
  size: count // bytes on disk: data and text
})

// Throws BAD_REQUEST (field id) for an id that cannot be a file name.
export function checkChatId(id) {
  if (!s.check(chatId, id).ok) throw bad('id', 'Not a chat id.')
  return id
}

// One line, at most MAX_CHAT_TITLE characters, cut at a word when it can be.
export function cleanChatTitle(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim().replace(/^["'#*\s]+|["'*\s]+$/g, '')
  if (t.length <= MAX_CHAT_TITLE) return t
  const cut = t.slice(0, MAX_CHAT_TITLE - 1)
  const at = cut.lastIndexOf(' ')
  return `${at > MAX_CHAT_TITLE / 2 ? cut.slice(0, at) : cut}…`
}

// Lowercase, without accents, so "Müller" finds "muller". Keeps the length
// of plain text close to the original, for snippets.
export function foldText(text) {
  return String(text ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
}

// The words of a search, folded; at most 20. Quotes keep a phrase together:
// 'invoice "north wind"' -> ['invoice', 'north wind'].
export function searchTerms(q) {
  const text = foldText(String(q ?? '').slice(0, MAX_CHAT_SEARCH))
  const out = []
  for (const m of text.matchAll(/"([^"]+)"|(\S+)/g)) {
    const t = (m[1] ?? m[2]).replace(/\s+/g, ' ').trim()
    if (t && !out.includes(t)) out.push(t)
  }
  return out.slice(0, 20)
}

// true when every term is in the title or the text.
export function chatMatches(terms, title, text) {
  if (!terms.length) return true
  const hay = `${foldText(title)}\n${foldText(text)}`
  return terms.every(t => hay.includes(t))
}

// About SNIPPET_CHARS of text around the first term found in it, on one
// line; the start of the text when no term is in it (a title match).
export function chatSnippet(terms, text) {
  const raw = String(text ?? '')
  const folded = foldText(raw)
  let at = -1
  for (const t of terms) {
    const i = folded.indexOf(t)
    if (i >= 0 && (at < 0 || i < at)) at = i
  }
  // foldText can change lengths (ligatures); map back through the ratio.
  const pos = at < 0 ? 0 : Math.floor(at * (raw.length / Math.max(1, folded.length)))
  const start = Math.max(0, pos - Math.floor(SNIPPET_CHARS / 3))
  const piece = raw.slice(start, start + SNIPPET_CHARS).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${piece}${start + SNIPPET_CHARS < raw.length ? '…' : ''}`
}

// The method list, for stubs and core's tests.
export const AI_STORE = Object.freeze({
  name: 'AiStore',
  methods: Object.freeze(['getKey', 'keyInfo', 'setKey', 'removeKey', 'read', 'write', 'list', 'appendUsage', 'readUsage',
    'listChats', 'searchChats', 'chatInfo', 'readChat', 'writeChat', 'setChatTitle', 'removeChat', 'removeAllChats'])
})
