// A draft saved from an AI proposal (the pane uses PUT /api/drafts/:id, then
// opens /compose?mode=draft) reopens with its In-Reply-To, References and
// From entry.

import { describe, it, expect, beforeEach } from 'vitest'
import { callRoute, setServerStubs } from '#test/contract.js'
import { saveDraft, init } from '#shared/api/compose.js'
import { COMPOSE_MODE } from '#shared/ai-tools.js'
import draftRoute from '../../server/api/drafts/[id].put.js'
import initRoute from '../../server/api/compose/init.get.js'
import { clearCopies } from '../../server/lib/message.js'
import { createStore, prefsWith, draftMessage } from './fixtures.js'

let store

beforeEach(() => {
  clearCopies()
  store = createStore()
  setServerStubs({ mailStore: store.impl, prefs: prefsWith() })
})

// What the pane sends for a reply proposal.
const proposalDraft = over => draftMessage({
  inReplyTo: '<m2@example.it>',
  references: ['<m0@example.it>', '<m1@example.it>', '<m2@example.it>'],
  ...over
})

async function saveAndReopen(message, id = 'ai-proposal-1') {
  const saved = await callRoute(saveDraft, draftRoute, { params: { id }, body: message })
  expect(saved.status).toBe(200)
  const { folder, uid } = saved.body
  const res = await callRoute(init, initRoute, { query: { mode: 'draft', folder, uid } })
  expect(res.status).toBe(200)
  return { saved: saved.body, res: res.body }
}

describe('a draft saved from a proposal', () => {
  it('reopens with In-Reply-To, References and the fixed From entry', async () => {
    const { saved, res } = await saveAndReopen(proposalDraft({ from: 'jo@example.com' }))
    expect(saved.folder).toBe('INBOX.Drafts')
    expect(res.identities[res.identity].email).toBe('jo@example.com')
    expect(res.message).toMatchObject({
      from: 'jo@example.com',
      to: 'Maria Rossi <maria@example.it>',
      subject: 'Re: Quote for the spindle mount',
      inReplyTo: '<m2@example.it>',
      references: ['<m0@example.it>', '<m1@example.it>', '<m2@example.it>'],
      source: { folder: 'INBOX.Drafts', uid: saved.uid, mode: 'draft' }
    })
    expect(res.message.body).toBe('Hi Maria,\n\nTen mounts next week works.\n')
    // A reopened draft gets no second signature.
    expect(res.signature).toBe(null)
  })

  it('keeps a wildcard From as typed', async () => {
    const { res } = await saveAndReopen(proposalDraft({ from: 'quotes@jo.example.com' }))
    expect(res.identities[res.identity].email).toBe('*@jo.example.com')
    expect(res.message.from).toBe('quotes@jo.example.com')
    expect(res.message.inReplyTo).toBe('<m2@example.it>')
  })

  it('a new-message proposal reopens with no threading headers', async () => {
    expect(COMPOSE_MODE.new).toBe('new')
    const { res } = await saveAndReopen(draftMessage({ subject: 'Spindle mounts' }))
    expect(res.message).toMatchObject({ from: 'jo@labs.example', subject: 'Spindle mounts', inReplyTo: null, references: [] })
  })
})
