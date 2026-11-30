// Shared setup for the pane tests: the recorded streams, a models answer,
// the plugin stubs with the pane's messages, and a mount helper.

import { reactive } from 'vue'
import { mount } from '@vue/test-utils'
import { createPluginStubs } from '#shared/plugins.js'
import answerCitations from '#test/fixtures/ai/streams/answer-citations.json'
import compacted from '#test/fixtures/ai/streams/compacted.json'
import draftProposal from '#test/fixtures/ai/streams/draft-proposal.json'
import error from '#test/fixtures/ai/streams/error.json'
import jobEstimate from '#test/fixtures/ai/streams/job-estimate.json'
import jobRun from '#test/fixtures/ai/streams/job-run.json'
import memoryUpdate from '#test/fixtures/ai/streams/memory-update.json'
import movesProposal from '#test/fixtures/ai/streams/moves-proposal.json'
import pause from '#test/fixtures/ai/streams/pause.json'
import pauseContinue from '#test/fixtures/ai/streams/pause-continue.json'
import stoppedSignout from '#test/fixtures/ai/streams/stopped-signout.json'
import stoppedUser from '#test/fixtures/ai/streams/stopped-user.json'
import toolError from '#test/fixtures/ai/streams/tool-error.json'
import { setupPane } from '../../lib/pane/register.js'
import { stubs as widgetStubs } from './kit-stubs.js'

export const STREAMS = {
  'answer-citations': answerCitations,
  compacted,
  'draft-proposal': draftProposal,
  error,
  'job-estimate': jobEstimate,
  'job-run': jobRun,
  'memory-update': memoryUpdate,
  'moves-proposal': movesProposal,
  pause,
  'pause-continue': pauseContinue,
  'stopped-signout': stoppedSignout,
  'stopped-user': stoppedUser,
  'tool-error': toolError
}

export const events = name => structuredClone(STREAMS[name].events)

// The (first) proposal a recorded stream carries, so assertions follow the
// fixture when it is re-recorded.
export const proposalOf = name => structuredClone(STREAMS[name].events.find(e => e.event === 'proposal').data.proposal)

export const MODELS = {
  models: [
    { id: 'meta/muse-ember', label: 'Fast', name: 'Muse Ember', default: false, available: true, contextLength: 1000000, priceIn: 0.1, priceOut: 0.5, reasoning: true },
    { id: 'openai/gpt-6.2-sol', label: 'Balanced', name: 'GPT-6.2 Sol', default: true, available: true, contextLength: 1050000, priceIn: 2, priceOut: 8, reasoning: true },
    { id: 'anthropic/claude-opus-5.5', label: 'Best', name: 'Claude Opus 5.5', default: false, available: false, contextLength: 1000000, priceIn: 5, priceOut: 25, reasoning: false }
  ],
  efforts: ['low', 'medium', 'high'],
  notice: null
}

export const FOLDERS = {
  delimiter: '.',
  folders: [
    { path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 6, unseen: 2, subscribed: true, noSelect: false },
    { path: 'Receipts', name: 'Receipts', parent: null, level: 0, role: null, total: 0, unseen: 0, subscribed: true, noSelect: false },
    { path: 'Lists', name: 'Lists', parent: null, level: 0, role: null, total: 0, unseen: 0, subscribed: true, noSelect: true },
    { path: 'Archive', name: 'Archive', parent: null, level: 0, role: 'archive', total: 0, unseen: 0, subscribed: true, noSelect: false }
  ]
}

const flags = { seen: true, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }
const noList = { id: null, post: null, help: null, subscribe: null, unsubscribe: null, archive: null, owner: null }

// What GET /api/message answers for a cited message.
export function message({ folder, uid }) {
  const who = { 1: ['Northwind Billing', 'billing@northwind.example', '2026-11-16T09:00:00Z'], 6: ['Northwind Supplies', 'billing@northwind-supplies.example', '2026-11-21T14:00:00Z'] }[uid] ||
    ['Ann Example', 'ann@example.com', '2026-11-01T10:00:00Z']
  return {
    folder, uid, uidValidity: 1762000001, messageId: `<m${uid}@x>`, inReplyTo: null, references: [],
    from: [{ name: who[0], address: who[1] }], to: [], cc: [], replyTo: [], date: who[2], dateOffset: 0,
    subject: `Message ${uid}`, priority: 'normal', flags, show: 'text', html: null, text: 'Hi', charsetNotice: null,
    parts: [], list: noList, mdn: null
  }
}

// Plugin stubs with the pane registered (its messages added through the
// plugin, as in the app). api: endpoint stubs on top of the defaults.
export function pluginStubs({ api = {}, ai = { site: true, enabled: true }, prefs } = {}) {
  const s = createPluginStubs({
    reactive,
    ai,
    prefs,
    api: {
      'ai.models': () => structuredClone(MODELS),
      'mail.get': q => message(q),
      'mail.list': q => ({ folder: q.folder, uidValidity: 1762000001, total: 0, page: 1, size: q.size, threaded: false, messages: [] }),
      'folders.list': () => structuredClone(FOLDERS),
      'ai.stop': () => ({ stopped: 'running' }),
      'ai.remove': () => undefined,
      ...api
    }
  })
  setupPane(s.globals)
  return s
}

// onPush(url): called on each push, after it is recorded (a fake page).
export function makeRouter(onPush) {
  const router = { pushed: [], push: p => { router.pushed.push(p); onPush?.(p); return Promise.resolve() }, resolve: p => ({ href: p }) }
  return router
}

export function mountWith(component, { stubs, props = {}, router = makeRouter(), attachTo } = {}) {
  return mount(component, {
    props,
    attachTo,
    global: { mocks: { ...stubs.globals, $router: router }, stubs: widgetStubs }
  })
}

// The chat calls of one kind.
export const chatCalls = (stubs, id = 'ai.chat') => stubs.calls.filter(c => c.id === id)
