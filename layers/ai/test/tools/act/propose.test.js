import { describe, it, expect } from 'vitest'
import { callTool, toolContext, ref, INBOX_V } from './helpers.js'

import proposeDraft from '../../../server/lib/tools/act/propose-draft.js'
import proposeMoves from '../../../server/lib/tools/act/propose-moves.js'

const NOTE = 'Shown to the user. Nothing happens until they accept.'

describe('propose_draft', () => {
  it('builds a new draft and emits a proposal; nothing is saved', async () => {
    const { ctx, events, world } = await toolContext()
    const ack = await callTool(ctx, proposeDraft, { mode: 'new', to: ['Bob <bob@x.example>'], subject: 'Lunch', body: 'Friday?' })
    expect(ack).toEqual({ proposal: expect.stringMatching(/^p_[A-Za-z0-9_-]+$/), kind: 'draft', note: NOTE })
    expect(events).toEqual([{ event: 'proposal', data: { proposal: {
      kind: 'draft', id: ack.proposal, mode: 'new', ref: null, from: '', to: ['Bob <bob@x.example>'], cc: [],
      subject: 'Lunch', body: 'Friday?', inReplyTo: null, references: []
    } } }])
    expect(world.calls).toEqual([])
  })

  it('fills a reply from the original: recipient, Re: subject, In-Reply-To and References', async () => {
    const { ctx, events } = await toolContext()
    await callTool(ctx, proposeDraft, { mode: 'reply', ref: ref(1), to: [], subject: '', body: 'Thanks, paid.' })
    const p = events[0].data.proposal
    expect(p).toMatchObject({
      mode: 'reply', ref: ref(1), to: ['Northwind Billing <billing@northwind.example>'], cc: [],
      subject: 'Re: Invoice 2026-117', inReplyTo: '<inv-117@northwind.example>', references: ['<inv-117@northwind.example>']
    })
  })

  it('keeps the model\'s recipients and subject when given', async () => {
    const { ctx, events } = await toolContext()
    await callTool(ctx, proposeDraft, { mode: 'reply', ref: ref(1), to: ['ap@northwind.example'], subject: 'Paid', body: 'x' })
    expect(events[0].data.proposal).toMatchObject({ to: ['ap@northwind.example'], subject: 'Paid', inReplyTo: '<inv-117@northwind.example>' })
  })

  it('reply all to the user\'s own sent mail goes to its recipients, without the user, and chains References', async () => {
    const { ctx, events } = await toolContext()
    await callTool(ctx, proposeDraft, { mode: 'replyAll', ref: ref(1, 'Sent'), to: [], subject: '', body: 'x' })
    expect(events[0].data.proposal).toMatchObject({
      to: ['Bob <bob@x.example>'], cc: ['Carol <carol@y.example>'], subject: 'Re: Plans',
      inReplyTo: '<sent-1@example.com>', references: ['<plans-0@x.example>', '<plans-1@x.example>', '<sent-1@example.com>']
    })
  })

  it('forward: Fwd: subject, no recipients, no In-Reply-To', async () => {
    const { ctx, events } = await toolContext()
    await callTool(ctx, proposeDraft, { mode: 'forward', ref: ref(6), to: [], subject: '', body: 'FYI' })
    expect(events[0].data.proposal).toMatchObject({ mode: 'forward', to: [], subject: 'Fwd: Invoice 2026-118', inReplyTo: null, references: [] })
  })

  it('accepts only the user\'s own From addresses', async () => {
    const { ctx, events } = await toolContext()
    await callTool(ctx, proposeDraft, { mode: 'new', from: 'AI User <AI@example.com>', to: [], subject: 's', body: 'b' })
    await callTool(ctx, proposeDraft, { mode: 'new', from: 'jo@ai.example', to: [], subject: 's', body: 'b' })
    expect(events.map(e => e.data.proposal.from)).toEqual(['ai@example.com', 'jo@ai.example'])
    await expect(callTool(ctx, proposeDraft, { mode: 'new', from: 'attacker@evil.example', to: [], subject: 's', body: 'b' }))
      .rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'from' })
    expect(events).toHaveLength(2)
  })

  it('needs a ref for reply and reports a stale ref', async () => {
    const { ctx, events } = await toolContext()
    await expect(callTool(ctx, proposeDraft, { mode: 'reply', to: [], subject: '', body: 'x' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'ref' })
    await expect(callTool(ctx, proposeDraft, { mode: 'reply', ref: `INBOX/${INBOX_V + 1}/1`, to: [], subject: '', body: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(callTool(ctx, proposeDraft, { mode: 'reply', ref: ref(99), to: [], subject: '', body: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(callTool(ctx, proposeDraft, { mode: 'reply', ref: 'Nope/1/1', to: [], subject: '', body: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(events).toEqual([])
  })
})

describe('propose_moves', () => {
  it('resolves refs to rows and emits a moves proposal', async () => {
    const { ctx, events } = await toolContext()
    const ack = await callTool(ctx, proposeMoves, { moves: [
      { ref: ref(1), target: 'Archive', reason: 'Paid invoice' },
      { ref: ref(4), target: 'Trash', reason: 'Phishing' }
    ] })
    expect(ack).toEqual({ proposal: expect.any(String), kind: 'moves', note: NOTE, count: 2 })
    const p = events[0].data.proposal
    expect(p.id).toBe(ack.proposal)
    expect(p.moves[0]).toEqual({
      ref: ref(1), folder: 'INBOX', uid: 1, uidValidity: INBOX_V, subject: 'Invoice 2026-117',
      from: 'Northwind Billing <billing@northwind.example>', date: '2026-11-16T09:00:00Z', target: 'Archive', reason: 'Paid invoice'
    })
    expect(p.moves[1]).toMatchObject({ uid: 4, target: 'Trash' })
  })

  it('refuses targets that do not exist or hold no mail', async () => {
    const { ctx, events } = await toolContext()
    await expect(callTool(ctx, proposeMoves, { moves: [{ ref: ref(1), target: 'INBOX.Trash', reason: 'x' }] }))
      .rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'moves', message: expect.stringContaining('"INBOX.Trash"') })
    await expect(callTool(ctx, proposeMoves, { moves: [{ ref: ref(1), target: 'Lists', reason: 'x' }] })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(events).toEqual([])
  })

  it('leaves out stale refs, duplicates and moves to the same folder, and says so', async () => {
    const { ctx, events } = await toolContext()
    const ack = await callTool(ctx, proposeMoves, { moves: [
      { ref: ref(2), target: 'Archive', reason: 'a' },
      { ref: ref(2), target: 'Trash', reason: 'dup' },
      { ref: ref(99), target: 'Archive', reason: 'gone' },
      { ref: `INBOX/${INBOX_V + 1}/3`, target: 'Archive', reason: 'old folder' },
      { ref: ref(5), target: 'INBOX', reason: 'same' }
    ] })
    expect(ack.count).toBe(1)
    expect(ack.note).toContain(`Left out (gone or folder changed): ${ref(99)}, INBOX/${INBOX_V + 1}/3.`)
    expect(ack.note).toContain('Already in the target: 1.')
    expect(events[0].data.proposal.moves.map(m => [m.uid, m.target])).toEqual([[2, 'Archive']])
  })

  it('fails when every ref is stale', async () => {
    const { ctx, events } = await toolContext()
    await expect(callTool(ctx, proposeMoves, { moves: [{ ref: ref(50), target: 'Archive', reason: 'x' }, { ref: 'Gone/1/1', target: 'Archive', reason: 'x' }] }))
      .rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(events).toEqual([])
  })

  it('takes up to 500 moves in one card', async () => {
    const { ctx, events, world } = await toolContext()
    const inbox = world.folders.get('INBOX')
    const base = inbox.messages[0]
    for (let uid = inbox.messages.length + 1; uid <= 500; uid++) inbox.messages.push({ ...base, uid, summary: { ...base.summary, uid } })
    const moves = inbox.messages.map(m => ({ ref: ref(m.uid), target: 'Archive', reason: 'old' }))
    const ack = await callTool(ctx, proposeMoves, { moves })
    expect(ack.count).toBe(500)
    expect(events[0].data.proposal.moves).toHaveLength(500)
    expect(world.calls.filter(c => c[0] === 'summaries')).toHaveLength(1)
  })
})
