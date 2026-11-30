// Stub tools, a stub world and an event collector for the agent tests. The
// real tools (B2, B3) are never loaded here.

import { check } from '#shared/schema.js'
import { CHAT_EVENTS } from '#shared/api/ai.js'
import { createAiStoreStub, stubAdapter } from '#shared/server-helpers.js'
import { MAIL_STORE } from '#shared/adapters.js'
import { readOnlyMailStore, formatRef } from '#shared/ai-tools.js'
import { siteDefaults } from '#shared/ai-site.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import { createAiFakeProvider } from '../../server/lib/providers/fake.js'

export const UIDV = 1762000001
export const DIR = 'test/fixtures/ai/providers'
export const ref = uid => formatRef({ folder: 'INBOX', uidValidity: UIDV, uid })

export const row = (uid, subject = `Message ${uid}`) => ({
  ref: ref(uid), date: '2026-11-20T09:14:03Z', from: 'Northwind <billing@northwind.example>', to: 'ai@example.com',
  subject, flags: ['seen'], size: 1000, hasAttachments: false
})

export function envelope(uid, { subject = `Message ${uid}`, text = 'Hello.', offset = 0, nextOffset = null } = {}) {
  return {
    kind: 'email', untrusted: true, ref: ref(uid), folder: 'INBOX', flags: ['seen'], size: 1200,
    headers: {
      date: '2026-11-20T09:14:03Z', from: { name: 'Northwind', address: 'billing@northwind.example' }, replyTo: null,
      to: [{ name: '', address: 'ai@example.com' }], cc: [], subject, messageId: '<m@x>', inReplyTo: null, listId: null,
      deliveredTo: 'ai@example.com', fromMe: false
    },
    auth: { spf: 'pass', dkim: 'pass', dkimDomain: 'northwind.example', dmarc: 'pass', aligned: true, spam: null, warnings: [] },
    attachments: [],
    body: { from: 'text', text, chars: offset + text.length + (nextOffset ? 1000 : 0), offset, nextOffset, truncated: nextOffset !== null, quotedCut: false, signatureCut: false, links: 0, hiddenTextRemoved: false }
  }
}

const folders = { folders: [{ path: 'INBOX', role: 'inbox', total: 6, unseen: 2, noSelect: false }, { path: 'Receipts', role: null, total: 0, unseen: 0, noSelect: false }], truncated: false }

// Stub tools that answer like the real ones. calls records [name, args].
export function stubTools(over = {}) {
  const calls = []
  const wrap = (name, fn) => async (ctx, args) => { calls.push([name, args]); return fn(ctx, args) }
  const base = {
    list_folders: () => folders,
    list_messages: (ctx, a) => ({ untrusted: true, folder: a.folder, page: 1, size: 20, total: 2, rows: [row(2), row(3)], truncated: false }),
    search: () => ({ untrusted: true, page: 1, size: 20, total: 2, rows: [row(1, 'Invoice 2026-117'), row(6, 'Invoice 2026-118')], truncated: false, counts: [{ folder: 'INBOX', count: 2 }] }),
    read_message: (ctx, a) => envelope(Number(a.ref.split('/').pop()), { subject: 'Invoice 2026-117' }),
    read_thread: (ctx, a) => ({ ref: a.ref, untrusted: true, total: 1, messages: [envelope(Number(a.ref.split('/').pop()))], truncated: false }),
    memory_write: async (ctx, a) => {
      const doc = await ctx.aiStore.write(a.scope, a.key, `## ${a.section}\n${a.text}\n`)
      ctx.emit('memory', { scope: a.scope, key: a.key ?? null, op: a.op, section: a.section })
      return { scope: doc.scope, key: doc.key, text: doc.text, size: doc.size, max: doc.max }
    },
    propose_draft: (ctx, a) => {
      ctx.emit('proposal', { proposal: { kind: 'draft', id: 'p1', mode: a.mode, ref: a.ref ?? null, from: a.from, to: a.to, cc: a.cc, subject: a.subject, body: a.body, inReplyTo: null, references: [] } })
      return { proposal: 'p1', kind: 'draft', note: 'Shown to the user. Nothing happens until they accept.' }
    },
    propose_moves: (ctx, a) => {
      ctx.emit('proposal', {
        proposal: {
          kind: 'moves', id: 'p2', moves: a.moves.map(m => ({ ref: m.ref, folder: 'INBOX', uid: Number(m.ref.split('/').pop()), uidValidity: UIDV, subject: 's', from: 'f', date: '2026-11-20T09:14:03Z', target: m.target, reason: m.reason }))
        }
      })
      return { proposal: 'p2', kind: 'moves', note: 'Shown to the user. Nothing moves until they accept.', count: a.moves.length }
    },
    summarize_job: ctx => {
      const estimate = { kind: 'job', id: 'p3', scope: 'folder', filter: { folder: 'INBOX', where: 'all' }, detail: 'brief', messages: 6, batches: 1, model: 'meta/muse-ember', estPromptTokens: 12000, estCost: 0.0013 }
      ctx.chat.jobs.set('p3', { estimate, at: Date.now() })
      ctx.emit('proposal', { proposal: estimate })
      return { proposal: 'p3', kind: 'job', note: 'Shown to the user as an estimate.', messages: 6, batches: 1, estCost: 0.0013 }
    },
    ...over
  }
  const map = Object.fromEntries(Object.entries(base).filter(([, fn]) => fn).map(([n, fn]) => [n, wrap(n, fn)]))
  return { tools: map, calls }
}

// A MailStore stub with status and summaries only; every write method
// throws "not stubbed", so a test sees any attempt to change mail.
export function stubMailStore(extra = {}) {
  const writes = []
  const impl = {
    status: async () => ({ total: 6, unseen: 2, uidValidity: UIDV, uidNext: 7 }),
    summaries: async (folder, uids) => ({
      uidValidity: UIDV,
      messages: uids.map(uid => ({ uid, from: [{ name: 'Ann', address: 'ann@northwind.example' }], to: [{ name: '', address: 'ai@example.com' }], cc: [], subject: 's', date: '2026-11-20T09:14:03Z', size: 1, flags: { seen: true, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }, attachment: false, depth: 0 }))
    }),
    ...extra
  }
  for (const m of ['moveMessages', 'copyMessages', 'deleteMessages', 'expungeMessages', 'setFlags', 'appendMessage']) {
    impl[m] = async () => { writes.push(m); throw new Error(`${m} must never be called`) }
  }
  const full = stubAdapter(MAIL_STORE, impl)
  return { full, readOnly: readOnlyMailStore(full), writes }
}

// emit for runAgentTurn: checks each event like defineStreamRoute does.
export function collector() {
  const events = []
  const emit = (name, data) => {
    const schema = CHAT_EVENTS[name]
    if (!schema) throw new Error(`unknown event ${name}`)
    const r = check(schema, data)
    if (!r.ok) throw new Error(`bad ${name} event: ${JSON.stringify(r.errors)}`)
    events.push({ event: name, data: r.value })
    return true
  }
  return { events, emit, names: () => events.map(e => e.event) }
}

export function newChat(id = 'c1') {
  return { id, messages: [], jobs: new Map(), paused: null, context: null, contextAt: null, provider: null, script: null }
}

// Options for runAgentTurn with a fake provider and stubs.
export function turnOpts({ script, tools, chat = newChat(), emit, site = siteDefaults(), ai, prefs, signal, ...rest } = {}) {
  const mail = stubMailStore()
  const aiState = { key: 'sk-or-v1-test-abcd', keyAt: null, files: new Map(), usage: [] }
  for (const [f, text] of Object.entries(ai?.files || {})) aiState.files.set(f, { text, updatedAt: '2026-11-23T00:00:00Z' })
  const doc = { ...defaultPrefs(), ...prefs }
  const provider = typeof script === 'object' && script.chat ? script : createAiFakeProvider({ script, dir: DIR, uidValidity: async () => UIDV })
  return {
    opts: {
      chat, action: 'send', text: 'Hello', model: 'meta/muse-ember', effort: 'medium',
      system: { version: 1, text: 'SYSTEM PROMPT' }, site, autoCompact: true,
      provider, key: aiState.key, tools: tools || {}, mailStore: mail.readOnly,
      aiStore: createAiStoreStub(aiState), prefs: s => structuredClone(doc[s]),
      session: { id: 's1', user: 'ai@example.com' }, emit, signal: signal || new AbortController().signal,
      contextLength: async () => 1000000,
      ...rest
    },
    provider, aiState, mail, chat
  }
}
