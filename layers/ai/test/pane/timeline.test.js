// The timeline reducer on every recorded stream (test/fixtures/ai/streams).

import { describe, it, expect } from 'vitest'
import { CHAT_EVENT_NAMES, CHAT_EVENTS } from '#shared/api/ai.js'
import { check } from '#shared/schema.js'
import { blankTimeline, applyEvent, openPause, push } from '../../lib/pane/timeline.js'
import { STREAMS, events, proposalOf } from './helpers.js'

function play(name, state = blankTimeline()) {
  state.turn += 1
  for (const e of events(name)) applyEvent(state, e.event, e.data)
  return state
}

const kinds = s => s.items.map(i => i.kind)

describe('recorded streams', () => {
  it('cover every chat event, and every event matches its schema', () => {
    const seen = new Set()
    for (const stream of Object.values(STREAMS)) {
      for (const e of stream.events) {
        seen.add(e.event)
        expect(check(CHAT_EVENTS[e.event], e.data).ok).toBe(true)
      }
    }
    expect([...seen].sort()).toEqual([...CHAT_EVENT_NAMES].sort())
  })
})

describe('applyEvent', () => {
  it('answer-citations: tool steps update in place, deltas join into one answer, usage sums, context, done', () => {
    const s = play('answer-citations')
    expect(kinds(s)).toEqual(['tool', 'tool', 'answer', 'usage'])
    expect(s.items[0]).toMatchObject({ toolId: 'call_1', status: 'done', summary: 'Searched INBOX: 2 matches' })
    expect(s.items[2].text).toContain('**80.00 EUR**')
    expect(s.items[2].text).toContain('[[INBOX/1762000001/6]]')
    expect(s.usage.promptTokens).toBe(2400 + 2900 + 3300)
    expect(s.usage.cost).toBeCloseTo(0.000255 + 0.000303 + 0.00035)
    expect(s.context).toEqual({ used: 3300, limit: 1000000, percent: 0.33 })
    expect(s.items[3]).toMatchObject({ kind: 'usage', model: 'meta/muse-ember', promptTokens: 8600, completionTokens: 95, refs: ['INBOX/1762000001/1', 'INBOX/1762000001/6'] })
    expect(s.status).toBe('idle')
  })

  it('tool-error: the step ends in error, then the answer', () => {
    const s = play('tool-error')
    expect(s.items[0]).toMatchObject({ kind: 'tool', status: 'error', summary: 'ref: Has the wrong format.' })
    expect(kinds(s)).toEqual(['tool', 'answer', 'usage'])
  })

  it('draft, moves and job proposals become cards', () => {
    expect(play('draft-proposal').items.find(i => i.kind === 'proposal')).toMatchObject({ state: 'open', proposal: { kind: 'draft', id: 'p1' } })
    expect(play('moves-proposal').items.find(i => i.kind === 'proposal').proposal.moves).toHaveLength(2)
    const job = play('job-estimate')
    const est = proposalOf('job-estimate')
    expect(job.items.find(i => i.kind === 'proposal').proposal).toEqual(est)
    expect(job.jobs[est.id]).toEqual({ status: 'open', progress: null })
  })

  it('job-run: progress goes to the running job, done ends it', () => {
    const s = play('job-estimate')
    s.jobs.p3.status = 'running'
    s.job = 'p3'
    s.turn += 1
    const seen = []
    for (const e of events('job-run')) {
      applyEvent(s, e.event, e.data)
      if (e.event === 'tool' && s.jobs.p3.progress) seen.push(s.jobs.p3.progress.done)
    }
    expect(seen).toEqual([0, 3, 6])
    expect(s.jobs.p3.status).toBe('done')
    expect(s.job).toBe('')
    expect(s.items.filter(i => i.kind === 'tool' && i.toolId === 'job_p3')).toHaveLength(1)
  })

  it('memory, compacted, pause, stopped and error lines', () => {
    expect(play('memory-update').items.find(i => i.kind === 'memory')).toMatchObject({ scope: 'user', section: 'Writing style' })
    expect(play('compacted').items[0]).toMatchObject({ kind: 'compacted', saved: 779000, auto: true })
    const p = play('pause')
    expect(p.status).toBe('paused')
    expect(openPause(p)).toMatchObject({ kind: 'pause', toolCalls: 50 })
    const ids = new Set(events('pause').filter(e => e.event === 'tool').map(e => e.data.id))
    expect(p.items.filter(i => i.kind === 'tool')).toHaveLength(ids.size)
    const c = play('pause-continue', p)
    expect(c.status).toBe('idle')
    expect(openPause(c)).toBe(null)
    expect(play('stopped-user')).toMatchObject({ status: 'stopped', stopReason: 'user' })
    expect(play('stopped-signout').items.at(-1)).toMatchObject({ kind: 'stopped', reason: 'signout' })
    const e = play('error')
    expect(e.status).toBe('error')
    expect(e.items[0]).toMatchObject({ kind: 'error', code: 'AI_CREDIT' })
  })

  it('a new turn starts a new answer and its own tool ids', () => {
    const s = play('answer-citations')
    push(s, { kind: 'user', text: 'again' })
    play('answer-citations', s)
    expect(s.items.filter(i => i.kind === 'answer')).toHaveLength(2)
    expect(s.items.filter(i => i.kind === 'tool' && i.toolId === 'call_1')).toHaveLength(2)
  })
})
