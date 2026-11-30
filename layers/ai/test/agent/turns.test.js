import { describe, it, expect, beforeEach } from 'vitest'
import { MAX_CHATS, agentStopUser, agentChat, agentBeginTurn, agentStopChat, agentForgetChat, agentEndSession, agentResetTurns, agentRunningTurn } from '../../server/lib/agent/turns.js'

const s1 = { id: 's1', user: 'a@example.com' }
const s2 = { id: 's2', user: 'a@example.com' }

describe('turn registry', () => {
  beforeEach(() => agentResetTurns())

  it('keeps chats per session, in memory', () => {
    expect(agentChat(s1, 'c1')).toBe(null)
    const c = agentChat(s1, 'c1', { create: true })
    expect(agentChat(s1, 'c1')).toBe(c)
    expect(agentChat(s2, 'c1')).toBe(null)
  })

  it('runs one turn per user', () => {
    const t = agentBeginTurn(s1, 'c1')
    expect(() => agentBeginTurn(s2, 'c2')).toThrow(expect.objectContaining({ code: 'AI_TURN_RUNNING' }))
    expect(agentRunningTurn('a@example.com')).toBe(t)
    t.end()
    expect(agentRunningTurn('a@example.com')).toBe(null)
    agentBeginTurn({ id: 's3', user: 'b@example.com' }, 'c1').end()
  })

  it('stops a running turn with reason user, only from its own session and chat', () => {
    const t = agentBeginTurn(s1, 'c1')
    expect(agentStopChat(s2, 'c1')).toBe('none')
    expect(agentStopChat(s1, 'c2')).toBe('none')
    expect(agentStopChat(s1, 'c1')).toBe('running')
    expect(t.signal.reason).toBe('user')
  })

  it('stops a paused turn', () => {
    const c = agentChat(s1, 'c1', { create: true })
    const settled = []
    c.paused = { state: {}, settle: r => settled.push(r) }
    expect(agentStopChat(s1, 'c1')).toBe('paused')
    expect(c.paused).toBe(null)
    expect(settled).toEqual(['user'])
  })

  it('New chat stops with new_chat and forgets the history', () => {
    agentChat(s1, 'c1', { create: true }).messages.push({ role: 'user', content: 'x' })
    const t = agentBeginTurn(s1, 'c1')
    agentForgetChat(s1, 'c1')
    expect(t.signal.reason).toBe('new_chat')
    expect(agentChat(s1, 'c1')).toBe(null)
  })

  it('the session end stops turns with its reason and forgets the chats', () => {
    const hooks = []
    const watch = (session, fn) => { hooks.push(fn); return () => {} }
    const c = agentChat(s1, 'c1', { create: true, watch })
    agentChat(s1, 'c2', { create: true, watch })
    expect(hooks).toHaveLength(1)
    const settled = []
    c.paused = { state: {}, settle: r => settled.push(r) }
    const t = agentBeginTurn(s1, 'c2')
    hooks[0]('expired')
    expect(t.signal.reason).toBe('expired')
    expect(settled).toEqual(['expired'])
    expect(agentChat(s1, 'c1')).toBe(null)
    agentEndSession('nope', 'restart')
  })

  it('keeps at most MAX_CHATS chats per session, dropping the oldest idle one', async () => {
    const first = agentChat(s1, 'c0', { create: true })
    const settled = []
    first.paused = { state: {}, settle: r => settled.push(r) }
    agentChat(s1, 'c1', { create: true })
    const t = agentBeginTurn(s1, 'c1') // running: never dropped
    for (let i = 2; i < MAX_CHATS; i++) {
      await new Promise(r => setTimeout(r, 1))
      agentChat(s1, `c${i}`, { create: true })
    }
    agentChat(s1, 'c2', { create: true }) // used again: newest
    agentChat(s1, 'new1', { create: true })
    expect(agentChat(s1, 'c0')).toBe(null)
    expect(settled).toEqual(['new_chat'])
    agentChat(s1, 'new2', { create: true })
    expect(agentChat(s1, 'c1')).not.toBe(null)
    expect(agentChat(s1, 'c3')).toBe(null)
    expect(agentChat(s1, 'c2')).not.toBe(null)
    t.end()
  })

  it('agentStopUser stops the user\'s running turn and every paused turn, in all sessions', () => {
    const settled = []
    const pause = (session, id) => { agentChat(session, id, { create: true }).paused = { state: {}, settle: r => settled.push(`${session.id}/${id} ${r}`) } }
    pause(s1, 'p1')
    pause(s2, 'p2')
    const other = { id: 's9', user: 'b@example.com' }
    pause(other, 'p3')
    agentChat(s1, 'c1', { create: true })
    const t = agentBeginTurn(s1, 'c1')
    expect(agentStopUser('a@example.com')).toEqual({ running: 'turn', paused: 2 })
    expect(t.signal.reason).toBe('user')
    expect(settled.sort()).toEqual(['s1/p1 user', 's2/p2 user'])
    expect(agentChat(s1, 'c1')).not.toBe(null) // history stays
    expect(agentChat(other, 'p3').paused).not.toBe(null)
    // Already aborted, nothing paused: nothing more to stop.
    expect(agentStopUser('a@example.com', 'user')).toEqual({ running: null, paused: 0 })
    t.end()
    const c = agentBeginTurn(other, 'p3', 'compact')
    expect(agentStopUser('b@example.com', 'expired')).toEqual({ running: 'compact', paused: 1 })
    expect(c.signal.reason).toBe('expired')
    c.end()
  })
})
