// Records chat streams from the fake provider through the real chat route
// (defineStreamRoute stub, the loop, the real B2 and B3 tools and job
// runner) on core's fake MailStore with the ai@example.com fixture mailbox
// (test/fixtures/mail), in the format of
// test/fixtures/ai/streams/*.json. streams.test.js compares them with the
// recorded fixtures and writes them out when BM_RECORD_STREAMS=<dir> is set:
//
//   BM_RECORD_STREAMS=/tmp/streams npx vitest run layers/ai/test/agent/streams.test.js
//
// The coordinator can copy those files over test/fixtures/ai/streams/.

import { callStreamRoute, setServerStubs } from '#test/contract.js'
import { chat } from '#shared/api/ai.js'
import { siteDefaults } from '#shared/ai-site.js'
import { createAgentHandlers } from '../../server/lib/agent/handlers.js'
import { agentResetTurns, agentTurnsIdle } from '../../server/lib/agent/turns.js'
import { agentTools, agentJobRunner } from '../../server/lib/tools/index.js'
import { createFakeWorld } from '#layers/core/server/adapters/fake/world.js'
import { mailStoreFor } from '#layers/core/server/adapters/fake/mail-store.js'
import { DIR } from './helpers.js'

export const STREAM_USER = 'ai@example.com'
const IDENTITIES = { addresses: [{ email: STREAM_USER, name: 'AI User', default: true }, { email: '*@ai.example.com' }] }

// A fresh fake world per recording, so memory writes and the like never leak.
// Write methods are wrapped to record any attempt; tools get a read-only view anyway.
function fixtureMailStore() {
  const world = createFakeWorld()
  const store = mailStoreFor(world, world.login(STREAM_USER, 'ai'))
  const writes = []
  for (const m of ['moveMessages', 'copyMessages', 'deleteMessages', 'expungeMessages', 'setFlags', 'appendMessage']) {
    const real = store[m]
    store[m] = (...a) => { writes.push(m); return real(...a) }
  }
  return { store, writes }
}

export const STREAM_CONTEXT = Object.freeze({ view: 'list', folder: 'INBOX', selection: [], message: null, draft: null })

// What each recordable fixture stream plays: the provider script and the
// request(s). Earlier requests set the chat up; the last one is recorded.
// titles: the chat gets a title after its answer (the title script).
export const STREAM_SOURCES = Object.freeze({
  'answer-citations': { script: 'answer-with-citation', titles: true, requests: [{ chatId: 'c1', text: 'What did Northwind bill me?' }] },
  'draft-proposal': { script: 'draft-reply', requests: [{ chatId: 'c2', text: 'Draft a reply' }] },
  'moves-proposal': { script: 'suggest-moves', requests: [{ chatId: 'c3', text: 'Where should these invoices go?' }] },
  'job-estimate': { script: 'summarize-job', requests: [{ chatId: 'c4', text: 'Summarize my inbox' }] },
  'memory-update': { script: 'memory-update', requests: [{ chatId: 'c5', text: 'Remember that I sign off with Cheers' }] },
  pause: { script: 'pause', requests: [{ chatId: 'c6', text: 'List my folders' }] },
  'pause-continue': { script: 'pause', requests: [{ chatId: 'c6', text: 'List my folders' }, { chatId: 'c6', action: 'continue' }] },
  error: { script: 'errors', requests: [{ chatId: 'c10', text: 'Hello' }] }
})

// -> { name, doc, request, events }
export async function recordStream(name, { script, requests, titles = false }, { tools = agentTools, runJob = agentJobRunner } = {}) {
  agentResetTurns()
  const mail = fixtureMailStore()
  setServerStubs({
    user: STREAM_USER,
    site: siteDefaults(),
    prefs: { ai: { enabled: true, model: '', effort: 'medium', autoCompact: true }, identities: IDENTITIES },
    ai: { key: 'sk-or-v1-test-key-abcd' },
    mailStore: mail.store
  })
  const h = createAgentHandlers({ tools, runJob, config: () => ({ provider: 'fake', fakeScripts: DIR, fakeScript: script }), log: () => {}, titles })
  const route = globalThis.defineStreamRoute(chat, h.chat)
  let res, request
  for (const r of requests) {
    request = r.action === 'continue' ? { ...r } : { ...r, context: { ...STREAM_CONTEXT } }
    res = await callStreamRoute(chat, route, { body: request })
  }
  await agentTurnsIdle()
  agentResetTurns()
  return { name, doc: `Recorded from the fake provider script ${script} (layers/ai/test/agent/streams.js).`, request, events: stableIds(res.events), writes: mail.writes }
}

// B3 makes random proposal ids. A recording uses the stable ids of the
// hand-written fixtures instead (job-run.json starts job p3), so re-recording
// gives the same files.
const STABLE_ID = { draft: 'p1', moves: 'p2', job: 'p3' }
function stableIds(events) {
  const map = new Map()
  for (const e of events) if (e.event === 'proposal') map.set(e.data.proposal.id, STABLE_ID[e.data.proposal.kind])
  return JSON.parse(JSON.stringify(events), (k, v) => (typeof v === 'string' && map.has(v) ? map.get(v) : v))
}

// "tool:running" etc.: the shape of a stream without its data.
export const streamShape = events => events.map(e => (e.event === 'tool' ? `tool:${e.data.status}` : e.event))
